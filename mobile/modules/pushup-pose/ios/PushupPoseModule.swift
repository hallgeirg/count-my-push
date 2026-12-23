import AVFoundation
import ExpoModulesCore

public class PushupPoseModule: Module {
  private let feedbackPlayer = PushupFeedbackPlayer.shared

  public func definition() -> ModuleDefinition {
    Name("PushupPose")

    Function("isNativePoseAvailable") { () -> Bool in
      return AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front) != nil
        || AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) != nil
    }

    AsyncFunction("getCameraPermissionStatus") { () -> String in
      switch AVCaptureDevice.authorizationStatus(for: .video) {
      case .authorized:
        return "granted"
      case .notDetermined:
        return "undetermined"
      case .denied, .restricted:
        return "denied"
      @unknown default:
        return "denied"
      }
    }

    AsyncFunction("requestCameraPermission") { () async -> String in
      let current = AVCaptureDevice.authorizationStatus(for: .video)
      if current == .authorized {
        return "granted"
      }
      if current == .denied || current == .restricted {
        return "denied"
      }
      let granted = await AVCaptureDevice.requestAccess(for: .video)
      return granted ? "granted" : "denied"
    }

    Function("playFeedbackCue") { (kind: String, audioEnabled: Bool, hapticsEnabled: Bool) in
      guard let cueKind = FeedbackCueKind(rawValue: kind) else { return }
      self.feedbackPlayer.trigger(kind: cueKind, audioEnabled: audioEnabled, hapticsEnabled: hapticsEnabled)
    }

    Function("stopFeedbackAudio") { () in
      self.feedbackPlayer.stop()
    }

    View(PushupPoseView.self) {
      Prop("isActive") { (view: PushupPoseView, active: Bool) in
        view.isActive = active
      }

      Prop("cameraPosition") { (view: PushupPoseView, position: String) in
        view.cameraPosition = position
      }

      Prop("audioEnabled") { (view: PushupPoseView, enabled: Bool) in
        view.audioEnabled = enabled
      }

      Prop("hapticsEnabled") { (view: PushupPoseView, enabled: Bool) in
        view.hapticsEnabled = enabled
      }

      Prop("depthAngleDeg") { (view: PushupPoseView, deg: Double) in
        view.depthAngleDeg = deg
      }

      Prop("lockoutAngleDeg") { (view: PushupPoseView, deg: Double) in
        view.lockoutAngleDeg = deg
      }

      Prop("descentStartAngleDeg") { (view: PushupPoseView, deg: Double) in
        view.descentStartAngleDeg = deg
      }

      Prop("resetToken") { (view: PushupPoseView, token: Int) in
        view.resetToken = token
      }

      OnViewDidUpdateProps { (view: PushupPoseView) in
        view.applyProps()
      }

      Events(
        "onPoseUpdate",
        "onRepCounted",
        "onDepthReached",
        "onFormFeedback",
        "onCameraStatus"
      )
    }
  }
}
