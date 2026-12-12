extends Node2D

@export_range(0.05, 3.0) var duration := 0.65
@export var tint := Color("78e8db")
@export_range(4, 240) var radius := 78.0
var progress := 1.0

func _ready() -> void:
 set_process(false)

func trigger(reduced_motion := false) -> void:
 seek(1.0 if reduced_motion else 0.0)
 set_process(not reduced_motion)

func seek(t: float) -> void:
 progress = clampf(t, 0.0, 1.0)
 if progress >= 1.0:
  set_process(false)
 queue_redraw()

func _process(delta: float) -> void:
 seek(progress + delta / maxf(duration, 0.001))

func _draw() -> void:
 for i in 3:
  var t := (progress - i * 0.12) / 0.76
  if t < 0.0 or t >= 1.0:
   continue
  var r := 3.0 + (radius - 3.0) * (1.0 - pow(1.0 - t, 2.0))
  draw_arc(Vector2.ZERO, r, 0, TAU, 96, Color(tint, tint.a * (1.0 - t)), 1.0 + 4.0 * (1.0 - t), true)
