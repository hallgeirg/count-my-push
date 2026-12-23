import CoreGraphics
import Foundation

struct PosePoint: Sendable {
  let x: Double
  let y: Double
  let confidence: Double
}

struct PoseFrame: Sendable {
  let timestampMs: Double
  /// Source frame width / height ratio so angles are computed in isotropic pixel geometry.
  let aspectRatio: Double
  let leftShoulder: PosePoint?
  let leftElbow: PosePoint?
  let leftWrist: PosePoint?
  let leftHip: PosePoint?
  let leftAnkle: PosePoint?
  let rightShoulder: PosePoint?
  let rightElbow: PosePoint?
  let rightWrist: PosePoint?
  let rightHip: PosePoint?
  let rightAnkle: PosePoint?
}

enum RepPhase: String, Sendable {
  case seeking
  case top
  case descending
  case bottom
}

enum FormCue: String, Sendable {
  case positionBody = "position_body"
  case lockoutStart = "lockout_start"
  case ready = "ready"
  case lowerControlled = "lower_controlled"
  case depthConfirmed = "depth_confirmed"
  case lockoutTop = "lockout_top"
  case shallowRep = "shallow_rep"
  case plankAlignment = "plank_alignment"
  case repComplete = "rep_complete"
}

enum RepEvent: Sendable {
  case depthReached(angleDeg: Int)
  case repCounted(repNumber: Int, minAngleDeg: Int, lockoutAngleDeg: Int, durationMs: Int)
  case shallowRep(minAngleDeg: Int, targetDepthDeg: Int)
}

struct RepValidatorConfig: Equatable, Sendable {
  var depthAngleDeg: Double = 92.0
  var lockoutAngleDeg: Double = 155.0
  var descentStartAngleDeg: Double = 142.0
  var shallowWarningAngleDeg: Double = 128.0
  var minPhaseHoldMs: Double = 45.0
  var initialLockoutHoldMs: Double = 120.0
  var minRepDurationMs: Double = 450.0
  var minConfidence: Double = 0.45
  var smoothingTauMs: Double = 45.0
  var trackingLostResetMs: Double = 1200.0
}

struct RepUpdate: Sendable {
  let phase: RepPhase
  let tracking: Bool
  let activeSide: String?
  let elbowAngleDeg: Int?
  let bodyLineAngleDeg: Int?
  let depthProgress: Double
  let repCount: Int
  let incompleteReps: Int
  let cue: FormCue
  let event: RepEvent?
}

private struct ArmReading {
  let angleDeg: Double
  let confidence: Double
  let bodyLineAngleDeg: Double?
}

/// Deterministic pushup rep validator enforcing full depth, dwell, and top lockout.
/// Mirrors `mobile/src/pose/repValidator.ts` so on-device Vision frames and JS tests share identical rules.
final class PushupRepEngine {
  private(set) var config: RepValidatorConfig

  private(set) var phase: RepPhase = .seeking
  private var smoothedAngle: Double?
  private(set) var repCount: Int = 0
  private(set) var incompleteReps: Int = 0
  private var lastTrackedAtMs: Double?
  private var repStartMs: Double?
  private var minAngleInRep: Double = 180.0
  private var depthHoldStartMs: Double?
  private var lockoutHoldStartMs: Double?
  private var seekingLockoutStartMs: Double?

  init(config: RepValidatorConfig = RepValidatorConfig()) {
    self.config = config
  }

  /// Update thresholds without discarding already-counted reps; resets any in-progress rep phase.
  func updateConfig(_ next: RepValidatorConfig) {
    guard next != config else { return }
    config = next
    resetInProgressRep()
  }

  func reset() {
    repCount = 0
    incompleteReps = 0
    lastTrackedAtMs = nil
    resetInProgressRep()
  }

  func resetInProgressRep() {
    phase = .seeking
    smoothedAngle = nil
    repStartMs = nil
    minAngleInRep = 180.0
    depthHoldStartMs = nil
    lockoutHoldStartMs = nil
    seekingLockoutStartMs = nil
  }

  func update(frame: PoseFrame) -> RepUpdate {
    let ts = frame.timestampMs
    let aspectRatio = frame.aspectRatio.isFinite && frame.aspectRatio > 0 ? frame.aspectRatio : 1.0

    // Reset interrupted reps even when the first frame after a tracking gap is valid.
    if let last = lastTrackedAtMs, ts - last > config.trackingLostResetMs {
      resetInProgressRep()
    }

    let left = readArm(
      shoulder: frame.leftShoulder,
      elbow: frame.leftElbow,
      wrist: frame.leftWrist,
      hip: frame.leftHip,
      ankle: frame.leftAnkle,
      aspectRatio: aspectRatio
    )
    let right = readArm(
      shoulder: frame.rightShoulder,
      elbow: frame.rightElbow,
      wrist: frame.rightWrist,
      hip: frame.rightHip,
      ankle: frame.rightAnkle,
      aspectRatio: aspectRatio
    )

    if left == nil && right == nil {
      return RepUpdate(
        phase: phase,
        tracking: false,
        activeSide: nil,
        elbowAngleDeg: smoothedAngle.map { Int($0.rounded()) },
        bodyLineAngleDeg: nil,
        depthProgress: computeDepthProgress(smoothedAngle),
        repCount: repCount,
        incompleteReps: incompleteReps,
        cue: .positionBody,
        event: nil
      )
    }

    let dtMs = lastTrackedAtMs.map { max(1.0, ts - $0) } ?? 33.0
    lastTrackedAtMs = ts

    let rawAngle: Double
    let activeSide: String
    let bodyLineAngleDeg: Double?

    if let l = left, let r = right {
      if abs(l.confidence - r.confidence) > 0.2 {
        if l.confidence > r.confidence {
          rawAngle = l.angleDeg
          activeSide = "left"
          bodyLineAngleDeg = l.bodyLineAngleDeg ?? r.bodyLineAngleDeg
        } else {
          rawAngle = r.angleDeg
          activeSide = "right"
          bodyLineAngleDeg = r.bodyLineAngleDeg ?? l.bodyLineAngleDeg
        }
      } else {
        let weight = l.confidence + r.confidence
        rawAngle = (l.angleDeg * l.confidence + r.angleDeg * r.confidence) / weight
        activeSide = "both"
        if let lb = l.bodyLineAngleDeg, let rb = r.bodyLineAngleDeg {
          bodyLineAngleDeg = (lb + rb) / 2.0
        } else {
          bodyLineAngleDeg = l.bodyLineAngleDeg ?? r.bodyLineAngleDeg
        }
      }
    } else if let l = left {
      rawAngle = l.angleDeg
      activeSide = "left"
      bodyLineAngleDeg = l.bodyLineAngleDeg
    } else {
      let r = right!
      rawAngle = r.angleDeg
      activeSide = "right"
      bodyLineAngleDeg = r.bodyLineAngleDeg
    }

    let tau = max(1.0, config.smoothingTauMs)
    let alpha = max(0.25, min(0.85, 1.0 - exp(-dtMs / tau)))
    let angle: Double
    if let prev = smoothedAngle {
      angle = prev + alpha * (rawAngle - prev)
    } else {
      angle = rawAngle
    }
    smoothedAngle = angle

    var event: RepEvent? = nil
    var cue: FormCue = .ready

    switch phase {
    case .seeking:
      if angle >= config.lockoutAngleDeg {
        if seekingLockoutStartMs == nil {
          seekingLockoutStartMs = ts
        }
        if let start = seekingLockoutStartMs, ts - start >= config.initialLockoutHoldMs {
          phase = .top
          seekingLockoutStartMs = nil
          cue = .ready
        } else {
          cue = .lockoutStart
        }
      } else {
        seekingLockoutStartMs = nil
        cue = .lockoutStart
      }

    case .top:
      if angle <= config.descentStartAngleDeg {
        phase = .descending
        repStartMs = ts
        minAngleInRep = angle
        depthHoldStartMs = angle <= config.depthAngleDeg ? ts : nil
        lockoutHoldStartMs = nil
        cue = .lowerControlled
      } else if let bodyLine = bodyLineAngleDeg, bodyLine < 135.0 {
        cue = .plankAlignment
      } else {
        cue = .ready
      }

    case .descending:
      if angle < minAngleInRep {
        minAngleInRep = angle
      }

      if angle <= config.depthAngleDeg {
        if depthHoldStartMs == nil {
          depthHoldStartMs = ts
        }
        lockoutHoldStartMs = nil
        if let start = depthHoldStartMs, ts - start >= config.minPhaseHoldMs {
          phase = .bottom
          depthHoldStartMs = nil
          event = .depthReached(angleDeg: Int(angle.rounded()))
          cue = .depthConfirmed
        } else {
          cue = .lowerControlled
        }
      } else {
        depthHoldStartMs = nil
        if angle >= config.lockoutAngleDeg {
          if lockoutHoldStartMs == nil {
            lockoutHoldStartMs = ts
          }
          if let start = lockoutHoldStartMs, ts - start >= config.minPhaseHoldMs {
            let reached = minAngleInRep
            phase = .top
            repStartMs = nil
            lockoutHoldStartMs = nil
            minAngleInRep = 180.0
            if reached <= config.shallowWarningAngleDeg {
              incompleteReps += 1
              event = .shallowRep(
                minAngleDeg: Int(reached.rounded()),
                targetDepthDeg: Int(config.depthAngleDeg.rounded())
              )
              cue = .shallowRep
            } else {
              cue = .ready
            }
          } else {
            cue = .lowerControlled
          }
        } else {
          lockoutHoldStartMs = nil
          cue = .lowerControlled
        }
      }

    case .bottom:
      if angle < minAngleInRep {
        minAngleInRep = angle
      }

      if angle >= config.lockoutAngleDeg {
        if lockoutHoldStartMs == nil {
          lockoutHoldStartMs = ts
        }
        if let start = lockoutHoldStartMs, ts - start >= config.minPhaseHoldMs {
          let duration = repStartMs.map { max(0.0, ts - $0) } ?? 0.0
          let minDeg = Int(minAngleInRep.rounded())
          let lockDeg = Int(angle.rounded())
          phase = .top
          repStartMs = nil
          lockoutHoldStartMs = nil
          minAngleInRep = 180.0

          if duration >= config.minRepDurationMs {
            repCount += 1
            event = .repCounted(
              repNumber: repCount,
              minAngleDeg: minDeg,
              lockoutAngleDeg: lockDeg,
              durationMs: Int(duration.rounded())
            )
            cue = .repComplete
          } else {
            cue = .ready
          }
        } else {
          cue = .lockoutTop
        }
      } else {
        lockoutHoldStartMs = nil
        cue = angle >= config.descentStartAngleDeg ? .lockoutTop : .depthConfirmed
      }
    }

    return RepUpdate(
      phase: phase,
      tracking: true,
      activeSide: activeSide,
      elbowAngleDeg: Int(angle.rounded()),
      bodyLineAngleDeg: bodyLineAngleDeg.map { Int($0.rounded()) },
      depthProgress: computeDepthProgress(angle),
      repCount: repCount,
      incompleteReps: incompleteReps,
      cue: cue,
      event: event
    )
  }

  private func readArm(
    shoulder: PosePoint?,
    elbow: PosePoint?,
    wrist: PosePoint?,
    hip: PosePoint?,
    ankle: PosePoint?,
    aspectRatio: Double
  ) -> ArmReading? {
    guard let s = shoulder, let e = elbow, let w = wrist else { return nil }
    let confidence = min(s.confidence, min(e.confidence, w.confidence))
    guard confidence >= config.minConfidence else { return nil }
    guard w.y >= s.y - 0.08 && w.y >= e.y - 0.14 else { return nil }
    // Reject clearly upright standing posture when hip is tracked.
    if let h = hip, h.confidence >= config.minConfidence {
      let torsoDx = abs(h.x - s.x) * aspectRatio
      let torsoDy = h.y - s.y
      if torsoDy > 0.2 && torsoDx < torsoDy * 0.38 {
        return nil
      }
    }
    guard let angle = computeJointAngle(s, e, w, aspectRatio: aspectRatio) else { return nil }

    var bodyLine: Double? = nil
    if let h = hip, let a = ankle, h.confidence >= config.minConfidence, a.confidence >= config.minConfidence {
      bodyLine = computeJointAngle(s, h, a, aspectRatio: aspectRatio)
    }

    return ArmReading(angleDeg: angle, confidence: confidence, bodyLineAngleDeg: bodyLine)
  }

  private func computeJointAngle(
    _ a: PosePoint,
    _ b: PosePoint,
    _ c: PosePoint,
    aspectRatio: Double
  ) -> Double? {
    let bax = (a.x - b.x) * aspectRatio
    let bay = a.y - b.y
    let bcx = (c.x - b.x) * aspectRatio
    let bcy = c.y - b.y
    let magBA = hypot(bax, bay)
    let magBC = hypot(bcx, bcy)
    guard magBA >= 1e-4 && magBC >= 1e-4 else { return nil }
    let cosTheta = max(-1.0, min(1.0, (bax * bcx + bay * bcy) / (magBA * magBC)))
    return acos(cosTheta) * 180.0 / .pi
  }

  private func computeDepthProgress(_ angle: Double?) -> Double {
    guard let angle = angle else { return 0.0 }
    let span = config.lockoutAngleDeg - config.depthAngleDeg
    guard span > 0 else { return 0.0 }
    return max(0.0, min(1.0, (config.lockoutAngleDeg - angle) / span))
  }
}
