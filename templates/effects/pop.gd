extends Node

@export_range(0.01, 2.0) var duration := 0.32
var active: Tween

static func sample(t: float) -> float:
 var u := clampf(t, 0.0, 1.0) - 1.0
 return 1.0 + 0.44 * u * u * u + 0.26 * u * u

func play(target: Control, reduced_motion := false) -> void:
 if active and active.is_valid():
  active.kill()
 target.pivot_offset = target.size * 0.5
 if reduced_motion or duration <= 0.0:
  target.scale = Vector2.ONE
  return
 target.scale = Vector2.ONE * sample(0.0)
 active = target.create_tween()
 active.tween_method(func(t: float):
  target.scale = Vector2.ONE * sample(t)
 , 0.0, 1.0, duration)
