extends Node

@export_range(0.01, 3.0) var duration := 0.24
var active: Tween

static func sample(start: Vector2, end: Vector2, fraction: float) -> Vector2:
 var t := clampf(fraction, 0.0, 1.0)
 return start.lerp(end, t * t * (3.0 - 2.0 * t))

func play(target: Control, end: Vector2, reduced_motion := false) -> void:
 if active and active.is_valid():
  active.kill()
 if reduced_motion or duration <= 0.0:
  target.position = end
  return
 var start := target.position
 active = create_tween()
 active.tween_method(func(t: float):
  if is_instance_valid(target):
   target.position = sample(start, end, t)
 , 0.0, 1.0, duration)
