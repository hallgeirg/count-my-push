import AVFoundation
import ExpoModulesCore
import UIKit
import Vision

private func configureVideoConnection(_ connection: AVCaptureConnection, mirrored: Bool) {
  if #available(iOS 17.0, *) {
    if connection.isVideoRotationAngleSupported(90) {
      connection.videoRotationAngle = 90
    }
  } else if connection.isVideoOrientationSupported {
    connection.videoOrientation = .portrait
  }
  if connection.isVideoMirroringSupported {
    connection.automaticallyAdjustsVideoMirroring = false
    connection.isVideoMirrored = mirrored
  }
}

private struct SkeletonSegment: Sendable {
  let ax: Double
  let ay: Double
  let bx: Double
  let by: Double
}

private struct SkeletonJoint: Sendable {
  let x: Double
  let y: Double
}

private struct SkeletonSnapshot: Sendable {
  let segments: [SkeletonSegment]
  let joints: [SkeletonJoint]
  let frameSize: CGSize
  let phase: RepPhase
}

/// Removes NotificationCenter tokens automatically on deallocation without touching `@MainActor`
/// state from `PushupPoseView.deinit`.
private final class NotificationObserverBag {
  private var tokens: [NSObjectProtocol] = []

  func add(_ token: NSObjectProtocol) {
    tokens.append(token)
  }

  deinit {
    let center = NotificationCenter.default
    for token in tokens {
      center.removeObserver(token)
    }
  }
}

/// Non-UI Vision frame processor running exclusively on `videoQueue`.
/// Separating capture delegate state from the `@MainActor` `ExpoView` avoids actor-isolation
/// conflicts under both Swift 5.9 and Swift 6 concurrency checking.
private final class VisionFrameProcessor: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate, @unchecked Sendable {
  let videoQueue = DispatchQueue(label: "no.hallgeirg.countmypush.pose.vision", qos: .userInitiated)
  private let sequenceHandler = VNSequenceRequestHandler()
  private let poseRequest = VNDetectHumanBodyPoseRequest()
  private let repEngine = PushupRepEngine()
  private let feedbackPlayer: PushupFeedbackPlayer

  private var audioEnabled = true
  private var hapticsEnabled = true
  private var lastPoseEmitMs: Double = 0
  private var lastEmittedPhase: RepPhase?

  @MainActor var onRenderSkeleton: ((SkeletonSnapshot) -> Void)?
  @MainActor var onClearSkeleton: (() -> Void)?
  @MainActor var onPoseUpdate: ((RepUpdate) -> Void)?
  @MainActor var onRepEvent: ((RepEvent) -> Void)?

  init(feedbackPlayer: PushupFeedbackPlayer) {
    self.feedbackPlayer = feedbackPlayer
    super.init()
  }

  func configure(
    audioEnabled: Bool,
    hapticsEnabled: Bool,
    depthAngleDeg: Double,
    lockoutAngleDeg: Double,
    descentStartAngleDeg: Double,
    resetAll: Bool
  ) {
    videoQueue.async { [weak self] in
      guard let self = self else { return }
      self.audioEnabled = audioEnabled
      self.hapticsEnabled = hapticsEnabled
      var next = self.repEngine.config
      next.depthAngleDeg = depthAngleDeg
      next.lockoutAngleDeg = lockoutAngleDeg
      next.descentStartAngleDeg = descentStartAngleDeg
      self.repEngine.updateConfig(next)
      if resetAll {
        self.repEngine.reset()
        self.lastEmittedPhase = nil
      }
    }
  }

  func resetInProgressRep() {
    videoQueue.async { [weak self] in
      self?.repEngine.resetInProgressRep()
      self?.lastEmittedPhase = nil
    }
  }

  func captureOutput(
    _ output: AVCaptureOutput,
    didOutput sampleBuffer: CMSampleBuffer,
    from connection: AVCaptureConnection
  ) {
    guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }

    let timestampMs = CACurrentMediaTime() * 1000.0
    let frameSize = CGSize(
      width: CGFloat(CVPixelBufferGetWidth(pixelBuffer)),
      height: CGFloat(CVPixelBufferGetHeight(pixelBuffer))
    )
    let aspectRatio = frameSize.height > 0 ? Double(frameSize.width / frameSize.height) : 1.0

    do {
      try sequenceHandler.perform([poseRequest], on: pixelBuffer, orientation: .up)
    } catch {
      return
    }

    guard let observation = poseRequest.results?.first else {
      let update = repEngine.update(
        frame: PoseFrame(
          timestampMs: timestampMs,
          aspectRatio: aspectRatio,
          leftShoulder: nil, leftElbow: nil, leftWrist: nil, leftHip: nil, leftAnkle: nil,
          rightShoulder: nil, rightElbow: nil, rightWrist: nil, rightHip: nil, rightAnkle: nil
        )
      )
      DispatchQueue.main.async { [weak self] in
        MainActor.assumeIsolated {
          self?.onClearSkeleton?()
        }
      }
      emitPoseIfNeeded(update: update, nowMs: timestampMs)
      return
    }

    let points = extractPoints(from: observation)
    let frame = PoseFrame(
      timestampMs: timestampMs,
      aspectRatio: aspectRatio,
      leftShoulder: points[.leftShoulder],
      leftElbow: points[.leftElbow],
      leftWrist: points[.leftWrist],
      leftHip: points[.leftHip],
      leftAnkle: points[.leftAnkle],
      rightShoulder: points[.rightShoulder],
      rightElbow: points[.rightElbow],
      rightWrist: points[.rightWrist],
      rightHip: points[.rightHip],
      rightAnkle: points[.rightAnkle]
    )

    let update = repEngine.update(frame: frame)
    handleUpdate(update, points: points, frameSize: frameSize, nowMs: timestampMs)
  }

  private func extractPoints(
    from observation: VNHumanBodyPoseObservation
  ) -> [VNHumanBodyPoseObservation.JointName: PosePoint] {
    guard let recognized = try? observation.recognizedPoints(.all) else { return [:] }
    var out: [VNHumanBodyPoseObservation.JointName: PosePoint] = [:]
    let joints: [VNHumanBodyPoseObservation.JointName] = [
      .leftShoulder, .leftElbow, .leftWrist, .leftHip, .leftAnkle,
      .rightShoulder, .rightElbow, .rightWrist, .rightHip, .rightAnkle
    ]
    for name in joints {
      if let pt = recognized[name], pt.confidence > 0.1 {
        // Vision uses bottom-left normalized origin; flip y to top-down [0, 1].
        out[name] = PosePoint(
          x: Double(pt.location.x),
          y: Double(1.0 - pt.location.y),
          confidence: Double(pt.confidence)
        )
      }
    }
    return out
  }

  private func buildSkeletonSnapshot(
    points: [VNHumanBodyPoseObservation.JointName: PosePoint],
    frameSize: CGSize,
    phase: RepPhase
  ) -> SkeletonSnapshot {
    let pairs: [(VNHumanBodyPoseObservation.JointName, VNHumanBodyPoseObservation.JointName)] = [
      (.leftShoulder, .leftElbow),
      (.leftElbow, .leftWrist),
      (.rightShoulder, .rightElbow),
      (.rightElbow, .rightWrist),
      (.leftShoulder, .rightShoulder),
      (.leftShoulder, .leftHip),
      (.rightShoulder, .rightHip),
      (.leftHip, .leftAnkle),
      (.rightHip, .rightAnkle)
    ]

    var segments: [SkeletonSegment] = []
    segments.reserveCapacity(pairs.count)
    for (aName, bName) in pairs {
      guard let a = points[aName], let b = points[bName],
            a.confidence >= 0.45, b.confidence >= 0.45 else { continue }
      segments.append(SkeletonSegment(ax: a.x, ay: a.y, bx: b.x, by: b.y))
    }

    var joints: [SkeletonJoint] = []
    joints.reserveCapacity(points.count)
    for (_, pt) in points where pt.confidence >= 0.45 {
      joints.append(SkeletonJoint(x: pt.x, y: pt.y))
    }

    return SkeletonSnapshot(
      segments: segments,
      joints: joints,
      frameSize: frameSize,
      phase: phase
    )
  }

  private func handleUpdate(
    _ update: RepUpdate,
    points: [VNHumanBodyPoseObservation.JointName: PosePoint],
    frameSize: CGSize,
    nowMs: Double
  ) {
    if let event = update.event {
      switch event {
      case .depthReached:
        feedbackPlayer.trigger(kind: .depth, audioEnabled: audioEnabled, hapticsEnabled: hapticsEnabled)
      case .repCounted:
        feedbackPlayer.trigger(kind: .rep, audioEnabled: audioEnabled, hapticsEnabled: hapticsEnabled)
      case .shallowRep:
        feedbackPlayer.trigger(kind: .shallow, audioEnabled: audioEnabled, hapticsEnabled: hapticsEnabled)
      }
      DispatchQueue.main.async { [weak self] in
        MainActor.assumeIsolated {
          self?.onRepEvent?(event)
        }
      }
    }

    let snapshot = buildSkeletonSnapshot(points: points, frameSize: frameSize, phase: update.phase)
    DispatchQueue.main.async { [weak self] in
      MainActor.assumeIsolated {
        self?.onRenderSkeleton?(snapshot)
      }
    }
    emitPoseIfNeeded(update: update, nowMs: nowMs)
  }

  private func emitPoseIfNeeded(update: RepUpdate, nowMs: Double) {
    let phaseChanged = update.phase != lastEmittedPhase
    let hasEvent = update.event != nil
    guard phaseChanged || hasEvent || (nowMs - lastPoseEmitMs >= 80.0) else { return }
    lastPoseEmitMs = nowMs
    lastEmittedPhase = update.phase

    DispatchQueue.main.async { [weak self] in
      MainActor.assumeIsolated {
        self?.onPoseUpdate?(update)
      }
    }
  }
}

/// Queue-confined holder allowing `AVCaptureSession` teardown inside `@Sendable` dispatch blocks.
private final class CaptureSessionHolder: @unchecked Sendable {
  let session = AVCaptureSession()
}

/// Non-UI AVFoundation capture session controller confined to `sessionQueue`.
/// Keeps all `AVCaptureSession` configuration and lifecycle state off `@MainActor`.
private final class CaptureSessionController: @unchecked Sendable {
  private let holder = CaptureSessionHolder()
  var captureSession: AVCaptureSession { holder.session }
  private let sessionQueue = DispatchQueue(label: "no.hallgeirg.countmypush.pose.session")
  private let processor: VisionFrameProcessor
  private var configuredPosition: String?
  private var shouldRunSession = false

  @MainActor var onStatus: ((String, String?) -> Void)?
  @MainActor var onPreviewMirrorChanged: ((Bool) -> Void)?
  @MainActor var onSessionStopped: (() -> Void)?

  init(processor: VisionFrameProcessor) {
    self.processor = processor
  }

  deinit {
    let sessionHolder = holder
    let queue = sessionQueue
    queue.async {
      if sessionHolder.session.isRunning {
        sessionHolder.session.stopRunning()
      }
    }
  }

  func start(position: String) {
    let desired: AVCaptureDevice.Position = position == "back" ? .back : .front
    let shouldMirror = (desired == .front)
    let frameProcessor = processor
    sessionQueue.async { [weak self] in
      guard let self = self else { return }
      self.shouldRunSession = true
      if self.configuredPosition != position {
        self.captureSession.beginConfiguration()
        self.captureSession.sessionPreset = self.captureSession.canSetSessionPreset(.vga640x480)
          ? .vga640x480
          : .medium

        for input in self.captureSession.inputs {
          self.captureSession.removeInput(input)
        }
        for output in self.captureSession.outputs {
          self.captureSession.removeOutput(output)
        }

        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: desired),
              let input = try? AVCaptureDeviceInput(device: device),
              self.captureSession.canAddInput(input) else {
          self.captureSession.commitConfiguration()
          self.notifyStatus("unavailable", message: "Fant ikke kamera på denne enheten.")
          return
        }
        self.captureSession.addInput(input)

        let videoOutput = AVCaptureVideoDataOutput()
        videoOutput.alwaysDiscardsLateVideoFrames = true
        videoOutput.videoSettings = [
          kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
        ]
        videoOutput.setSampleBufferDelegate(frameProcessor, queue: frameProcessor.videoQueue)

        guard self.captureSession.canAddOutput(videoOutput) else {
          self.captureSession.commitConfiguration()
          self.notifyStatus("unavailable", message: "Kunne ikke starte videostrøm for pose-deteksjon.")
          return
        }
        self.captureSession.addOutput(videoOutput)

        if let outputConn = videoOutput.connection(with: .video) {
          configureVideoConnection(outputConn, mirrored: shouldMirror)
        }

        self.captureSession.commitConfiguration()
        self.configuredPosition = position

        DispatchQueue.main.async { [weak self] in
          MainActor.assumeIsolated {
            self?.onPreviewMirrorChanged?(shouldMirror)
          }
        }
      }

      if self.shouldRunSession && !self.captureSession.isRunning {
        self.captureSession.startRunning()
      }
      if self.shouldRunSession && self.captureSession.isRunning {
        self.notifyStatus("running", message: nil)
      } else if self.shouldRunSession {
        self.notifyStatus("unavailable", message: "Kunne ikke starte kameraet.")
      }
    }
  }

  func stop() {
    sessionQueue.async { [weak self] in
      guard let self = self else { return }
      self.shouldRunSession = false
      if self.captureSession.isRunning {
        self.captureSession.stopRunning()
      }
      DispatchQueue.main.async { [weak self] in
        MainActor.assumeIsolated {
          self?.onSessionStopped?()
        }
      }
    }
  }

  private func notifyStatus(_ status: String, message: String?) {
    DispatchQueue.main.async { [weak self] in
      MainActor.assumeIsolated {
        self?.onStatus?(status, message)
      }
    }
  }
}

/// Native iOS camera view running AVFoundation capture + Vision `VNDetectHumanBodyPoseRequest`,
/// rendering a subtle skeleton overlay and validating pushup reps.
final class PushupPoseView: ExpoView {
  // MARK: - Expo Events
  let onPoseUpdate = EventDispatcher()
  let onRepCounted = EventDispatcher()
  let onDepthReached = EventDispatcher()
  let onFormFeedback = EventDispatcher()
  let onCameraStatus = EventDispatcher()

  // MARK: - Configurable Props
  var isActive: Bool = true
  var cameraPosition: String = "front"
  var audioEnabled: Bool = true
  var hapticsEnabled: Bool = true
  var depthAngleDeg: Double = 92.0
  var lockoutAngleDeg: Double = 155.0
  var descentStartAngleDeg: Double = 142.0
  var resetToken: Int = 0

  // MARK: - Controllers & Layers
  private let feedbackPlayer = PushupFeedbackPlayer.shared
  private let processor: VisionFrameProcessor
  private let sessionController: CaptureSessionController
  private let observerBag = NotificationObserverBag()

  private var previewLayer: AVCaptureVideoPreviewLayer?
  private let bonesLayer = CAShapeLayer()
  private let jointsLayer = CAShapeLayer()

  private var lastResetToken: Int = 0
  private var lastEmittedStatus: String?
  private var isAttachedToWindow = false
  private var isAppForeground = true

  required init(appContext: AppContext? = nil) {
    let frameProcessor = VisionFrameProcessor(feedbackPlayer: PushupFeedbackPlayer.shared)
    self.processor = frameProcessor
    self.sessionController = CaptureSessionController(processor: frameProcessor)
    super.init(appContext: appContext)
    backgroundColor = UIColor(red: 0.05, green: 0.07, blue: 0.12, alpha: 1.0)
    clipsToBounds = true
    isAppForeground = UIApplication.shared.applicationState != .background
    setupLayers()
    setupCallbacks()
    setupLifecycleObservers()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    previewLayer?.frame = bounds
    bonesLayer.frame = bounds
    jointsLayer.frame = bounds
    CATransaction.commit()
  }

  override func willMove(toWindow newWindow: UIWindow?) {
    super.willMove(toWindow: newWindow)
    isAttachedToWindow = (newWindow != nil)
    if newWindow == nil {
      sessionController.stop()
      processor.resetInProgressRep()
      feedbackPlayer.stop()
    }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    isAttachedToWindow = (window != nil)
    if isAttachedToWindow {
      applyProps()
    }
  }

  func applyProps() {
    let clampedDepth = max(65.0, min(115.0, depthAngleDeg))
    let clampedLockout = max(140.0, min(175.0, lockoutAngleDeg))
    let clampedDescent = max(clampedDepth + 15.0, min(clampedLockout - 5.0, descentStartAngleDeg))
    let needsReset = resetToken != lastResetToken
    lastResetToken = resetToken

    processor.configure(
      audioEnabled: audioEnabled,
      hapticsEnabled: hapticsEnabled,
      depthAngleDeg: clampedDepth,
      lockoutAngleDeg: clampedLockout,
      descentStartAngleDeg: clampedDescent,
      resetAll: needsReset
    )

    if !canRunCapture() {
      sessionController.stop()
      processor.resetInProgressRep()
      if !isActive {
        emitStatus("paused", message: nil)
      }
      return
    }

    checkPermissionsAndStart()
  }

  private func canRunCapture() -> Bool {
    return isActive && isAttachedToWindow && isAppForeground
  }

  private func setupLayers() {
    let preview = AVCaptureVideoPreviewLayer(session: sessionController.captureSession)
    preview.videoGravity = .resizeAspectFill
    layer.addSublayer(preview)
    previewLayer = preview

    bonesLayer.fillColor = UIColor.clear.cgColor
    bonesLayer.strokeColor = UIColor(red: 0.0, green: 0.318, blue: 1.0, alpha: 0.85).cgColor
    bonesLayer.lineWidth = 3.0
    bonesLayer.lineCap = .round
    bonesLayer.lineJoin = .round
    layer.addSublayer(bonesLayer)

    jointsLayer.fillColor = UIColor.white.cgColor
    jointsLayer.strokeColor = UIColor(red: 0.0, green: 0.318, blue: 1.0, alpha: 1.0).cgColor
    jointsLayer.lineWidth = 2.0
    layer.addSublayer(jointsLayer)
  }

  private func setupCallbacks() {
    processor.onRenderSkeleton = { [weak self] snapshot in
      self?.renderSkeleton(snapshot)
    }
    processor.onClearSkeleton = { [weak self] in
      self?.clearSkeleton()
    }
    processor.onPoseUpdate = { [weak self] update in
      self?.emitPoseUpdate(update)
    }
    processor.onRepEvent = { [weak self] event in
      self?.emitRepEvent(event)
    }

    sessionController.onStatus = { [weak self] status, message in
      self?.emitStatus(status, message: message)
    }
    sessionController.onPreviewMirrorChanged = { [weak self] mirrored in
      guard let self = self, let previewConn = self.previewLayer?.connection else { return }
      configureVideoConnection(previewConn, mirrored: mirrored)
    }
    sessionController.onSessionStopped = { [weak self] in
      self?.clearSkeleton()
    }
  }

  private func setupLifecycleObservers() {
    let center = NotificationCenter.default
    let session = sessionController.captureSession

    observerBag.add(
      center.addObserver(
        forName: UIApplication.willResignActiveNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        MainActor.assumeIsolated {
          guard let self = self else { return }
          self.isAppForeground = false
          self.sessionController.stop()
          self.processor.resetInProgressRep()
          self.feedbackPlayer.stop()
          self.emitStatus("paused", message: nil)
        }
      }
    )
    observerBag.add(
      center.addObserver(
        forName: UIApplication.didBecomeActiveNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        MainActor.assumeIsolated {
          guard let self = self else { return }
          self.isAppForeground = true
          self.applyProps()
        }
      }
    )
    observerBag.add(
      center.addObserver(
        forName: AVCaptureSession.wasInterruptedNotification,
        object: session,
        queue: .main
      ) { [weak self] _ in
        MainActor.assumeIsolated {
          guard let self = self else { return }
          self.processor.resetInProgressRep()
          self.emitStatus("paused", message: "Kameraet ble avbrutt av systemet.")
        }
      }
    )
    observerBag.add(
      center.addObserver(
        forName: AVCaptureSession.interruptionEndedNotification,
        object: session,
        queue: .main
      ) { [weak self] _ in
        MainActor.assumeIsolated {
          self?.applyProps()
        }
      }
    )
    observerBag.add(
      center.addObserver(
        forName: AVCaptureSession.runtimeErrorNotification,
        object: session,
        queue: .main
      ) { [weak self] _ in
        MainActor.assumeIsolated {
          guard let self = self else { return }
          self.emitStatus("unavailable", message: "Kamerastrømmen stoppet uventet.")
          self.applyProps()
        }
      }
    )
  }

  private func checkPermissionsAndStart() {
    let status = AVCaptureDevice.authorizationStatus(for: .video)
    switch status {
    case .authorized:
      sessionController.start(position: cameraPosition)
    case .notDetermined:
      AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
        DispatchQueue.main.async {
          MainActor.assumeIsolated {
            guard let self = self else { return }
            if granted {
              if self.canRunCapture() {
                self.sessionController.start(position: self.cameraPosition)
              }
            } else {
              self.emitStatus(
                "denied",
                message: "Kameratilgang er avslått. Aktiver i Innstillinger for å bruke auto-telling."
              )
            }
          }
        }
      }
    case .denied, .restricted:
      emitStatus(
        "denied",
        message: "Kameratilgang er avslått. Aktiver i Innstillinger for å bruke auto-telling."
      )
    @unknown default:
      emitStatus("unavailable", message: "Kameraet er ikke tilgjengelig på denne enheten.")
    }
  }

  private func emitPoseUpdate(_ update: RepUpdate) {
    var payload: [String: Any] = [
      "phase": update.phase.rawValue,
      "tracking": update.tracking,
      "depthProgress": update.depthProgress,
      "repCount": update.repCount,
      "incompleteReps": update.incompleteReps,
      "cue": update.cue.rawValue
    ]
    if let side = update.activeSide {
      payload["activeSide"] = side
    }
    if let elbow = update.elbowAngleDeg {
      payload["elbowAngleDeg"] = elbow
    }
    if let bodyLine = update.bodyLineAngleDeg {
      payload["bodyLineAngleDeg"] = bodyLine
    }
    onPoseUpdate(payload)
  }

  private func emitRepEvent(_ event: RepEvent) {
    switch event {
    case .depthReached(let angleDeg):
      onDepthReached(["angleDeg": angleDeg])
    case .repCounted(let repNumber, let minAngleDeg, let lockoutAngleDeg, let durationMs):
      onRepCounted([
        "repNumber": repNumber,
        "minAngleDeg": minAngleDeg,
        "lockoutAngleDeg": lockoutAngleDeg,
        "durationMs": durationMs
      ])
    case .shallowRep(let minAngleDeg, let targetDepthDeg):
      onFormFeedback([
        "type": "shallow_rep",
        "minAngleDeg": minAngleDeg,
        "targetDepthDeg": targetDepthDeg
      ])
    }
  }

  private func emitStatus(_ status: String, message: String?) {
    if status == "running" && lastEmittedStatus == "running" && message == nil {
      return
    }
    lastEmittedStatus = status
    var payload: [String: Any] = ["status": status]
    if let message = message {
      payload["message"] = message
    }
    onCameraStatus(payload)
  }

  private func clearSkeleton() {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    bonesLayer.path = nil
    jointsLayer.path = nil
    CATransaction.commit()
  }

  private func renderSkeleton(_ snapshot: SkeletonSnapshot) {
    let size = bounds.size
    let frameSize = snapshot.frameSize
    guard size.width > 0 && size.height > 0 && frameSize.width > 0 && frameSize.height > 0 else { return }

    // Match AVCaptureVideoPreviewLayer `.resizeAspectFill` projection.
    let scale = max(size.width / frameSize.width, size.height / frameSize.height)
    let scaledW = frameSize.width * scale
    let scaledH = frameSize.height * scale
    let offsetX = (size.width - scaledW) * 0.5
    let offsetY = (size.height - scaledH) * 0.5
    func project(_ x: Double, _ y: Double) -> CGPoint {
      CGPoint(x: offsetX + CGFloat(x) * scaledW, y: offsetY + CGFloat(y) * scaledH)
    }

    let accentColor: UIColor
    switch snapshot.phase {
    case .bottom:
      accentColor = UIColor(red: 0.075, green: 0.467, blue: 0.306, alpha: 0.95)
    case .descending:
      accentColor = UIColor(red: 0.0, green: 0.318, blue: 1.0, alpha: 0.95)
    default:
      accentColor = UIColor(red: 0.725, green: 0.792, blue: 1.0, alpha: 0.85)
    }

    let bonePath = UIBezierPath()
    for seg in snapshot.segments {
      bonePath.move(to: project(seg.ax, seg.ay))
      bonePath.addLine(to: project(seg.bx, seg.by))
    }

    let jointPath = UIBezierPath()
    for joint in snapshot.joints {
      let center = project(joint.x, joint.y)
      jointPath.append(UIBezierPath(ovalIn: CGRect(x: center.x - 4.5, y: center.y - 4.5, width: 9, height: 9)))
    }

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    bonesLayer.strokeColor = accentColor.cgColor
    jointsLayer.strokeColor = accentColor.cgColor
    bonesLayer.path = bonePath.cgPath
    jointsLayer.path = jointPath.cgPath
    CATransaction.commit()
  }
}
