extends Node2D

@export_range(1, 128) var count := 24
@export_range(0.05, 3.0) var duration := 0.55
@export var tint := Color("78e8db")
var progress := 1.0

func _ready() -> void:
 set_process(false)

func trigger(reduced_motion := false) -> void:
 seek(1.0 if reduced_motion else 0.0)
 set_process(not reduced_motion)

func seek(fraction: float) -> void:
 progress = clampf(fraction, 0.0, 1.0)
 queue_redraw()

func _process(delta: float) -> void:
 seek(progress + delta / maxf(duration, 0.01))
 if progress >= 1.0:
  set_process(false)

func _draw() -> void:
 if progress >= 1.0:
  return
 var fade := 1.0 - progress
 var radius := 5.0 + 62.0 * (1.0 - fade * fade)
 draw_arc(Vector2.ZERO, radius * 0.8, 0, TAU, 64, Color(tint, fade * 0.65), 2.0, true)
 for i in clampi(count, 1, 128):
  var direction := Vector2.RIGHT.rotated(i * 2.399963)
  var pos := direction * radius * (0.6 + 0.4 * sin(i * 7.0) ** 2)
  draw_line(pos, pos + direction * (2.0 + fade * 9.0), Color(tint, fade), 2.0, true)
