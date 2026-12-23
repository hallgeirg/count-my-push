import AVFoundation
import UIKit

enum FeedbackCueKind: String, Sendable {
  case depth
  case rep
  case shallow
  case milestone
}

/// Queue-confined audio engine wrapper so teardown blocks only capture a `Sendable` owner.
private final class AudioEngineHolder: @unchecked Sendable {
  let engine = AVAudioEngine()
  let playerNode = AVAudioPlayerNode()
}

/// Low-latency synthesized tones + native UIKit haptics for rep feedback.
/// Uses `.ambient` (which mixes automatically with other audio and respects the mute switch).
final class PushupFeedbackPlayer: @unchecked Sendable {
  static let shared = PushupFeedbackPlayer()

  private let holder = AudioEngineHolder()
  private var engine: AVAudioEngine { holder.engine }
  private var playerNode: AVAudioPlayerNode { holder.playerNode }
  private let format: AVAudioFormat
  private let audioQueue = DispatchQueue(label: "no.hallgeirg.countmypush.pose.audio")
  private var isEngineConfigured = false

  init() {
    self.format = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 1)!
  }

  deinit {
    let engineHolder = holder
    audioQueue.async {
      engineHolder.playerNode.stop()
      if engineHolder.engine.isRunning {
        engineHolder.engine.stop()
      }
    }
  }

  func stop() {
    let engineHolder = holder
    audioQueue.async {
      engineHolder.playerNode.stop()
      if engineHolder.engine.isRunning {
        engineHolder.engine.stop()
      }
    }
  }

  func trigger(kind: FeedbackCueKind, audioEnabled: Bool, hapticsEnabled: Bool) {
    if hapticsEnabled {
      DispatchQueue.main.async {
        MainActor.assumeIsolated {
          Self.playHaptic(kind)
        }
      }
    }
    if audioEnabled {
      audioQueue.async { [weak self] in
        self?.playTone(kind)
      }
    }
  }

  @MainActor
  private static func playHaptic(_ kind: FeedbackCueKind) {
    switch kind {
    case .depth:
      let gen = UIImpactFeedbackGenerator(style: .light)
      gen.prepare()
      gen.impactOccurred(intensity: 0.75)
    case .rep:
      let gen = UIImpactFeedbackGenerator(style: .medium)
      gen.prepare()
      gen.impactOccurred(intensity: 1.0)
    case .shallow:
      let gen = UIImpactFeedbackGenerator(style: .soft)
      gen.prepare()
      gen.impactOccurred(intensity: 0.5)
    case .milestone:
      let gen = UINotificationFeedbackGenerator()
      gen.prepare()
      gen.notificationOccurred(.success)
    }
  }

  private func ensureEngineStarted() -> Bool {
    if !isEngineConfigured {
      let session = AVAudioSession.sharedInstance()
      do {
        // `.ambient` automatically mixes with background audio and obeys the silent switch.
        try session.setCategory(.ambient, mode: .default, options: [])
        try session.setActive(true, options: [])
      } catch {
        return false
      }
      engine.attach(playerNode)
      engine.connect(playerNode, to: engine.mainMixerNode, format: format)
      isEngineConfigured = true
    }
    if !engine.isRunning {
      do {
        try engine.start()
      } catch {
        return false
      }
    }
    return true
  }

  private func playTone(_ kind: FeedbackCueKind) {
    guard ensureEngineStarted() else { return }
    let buffer: AVAudioPCMBuffer?
    switch kind {
    case .depth:
      buffer = makeToneBuffer(segments: [(440.0, 0.045, 0.16)])
    case .rep:
      buffer = makeToneBuffer(segments: [(587.33, 0.055, 0.22), (880.0, 0.085, 0.24)])
    case .shallow:
      buffer = makeToneBuffer(segments: [(220.0, 0.08, 0.14)])
    case .milestone:
      buffer = makeToneBuffer(segments: [
        (523.25, 0.07, 0.2),
        (659.25, 0.07, 0.22),
        (783.99, 0.13, 0.24),
      ])
    }
    guard let pcm = buffer else { return }
    playerNode.scheduleBuffer(pcm, at: nil, options: [], completionHandler: nil)
    if !playerNode.isPlaying {
      playerNode.play()
    }
  }

  private func makeToneBuffer(segments: [(freq: Double, duration: Double, gain: Double)]) -> AVAudioPCMBuffer? {
    let sampleRate = format.sampleRate
    let totalFrames = segments.reduce(0) { $0 + Int($1.duration * sampleRate) }
    guard totalFrames > 0,
          let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(totalFrames)),
          let data = buffer.floatChannelData?[0] else {
      return nil
    }
    buffer.frameLength = AVAudioFrameCount(totalFrames)

    var cursor = 0
    for seg in segments {
      let count = Int(seg.duration * sampleRate)
      let fadeSamples = max(1, Int(0.008 * sampleRate))
      for i in 0..<count {
        let t = Double(i) / sampleRate
        let envIn = min(1.0, Double(i) / Double(fadeSamples))
        let envOut = min(1.0, Double(count - 1 - i) / Double(fadeSamples))
        let envelope = min(envIn, envOut)
        let sample = sin(2.0 * .pi * seg.freq * t) * seg.gain * envelope
        data[cursor + i] = Float(sample)
      }
      cursor += count
    }
    return buffer
  }
}
