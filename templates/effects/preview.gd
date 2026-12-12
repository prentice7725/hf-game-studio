extends SceneTree

func _init() -> void:
 run.call_deferred()

func run() -> void:
 var args := OS.get_cmdline_user_args()
 var kind := args[0]
 var check := args[1] == "check"
 var backdrop := ColorRect.new()
 backdrop.color = Color("081521")
 backdrop.size = Vector2(1000, 240)
 root.add_child(backdrop)
 for i in 5:
  var t := i / 4.0
  var center := Vector2(100 + i * 200, 110)
  var plate := ColorRect.new()
  plate.position = center - Vector2(94, 94)
  plate.size = Vector2(188, 188)
  plate.color = Color("10283b")
  root.add_child(plate)
  var label := Label.new()
  label.text = str(i * 25) + "%"
  label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
  label.size = Vector2(188, 28)
  label.position = center + Vector2(-94, 96)
  root.add_child(label)
  if kind in ["vfx", "ripple"]:
   var burst = load("res://burst.gd" if kind == "vfx" else "res://ripple.gd").new()
   root.add_child(burst)
   burst.position = center
   burst.trigger()
   burst._process(burst.duration)
   if burst.is_processing() or burst.progress != 1.0:
    quit(1)
    return
   burst.trigger()
   burst.trigger(true)
   if burst.is_processing() or burst.progress != 1.0:
    quit(1)
    return
   burst.seek(t)
  elif kind == "pop":
   var pop = load("res://pop.gd").new()
   root.add_child(pop)
   var badge := ColorRect.new()
   badge.size = Vector2(110, 72)
   badge.position = center - badge.size * 0.5
   badge.color = Color("78e8db")
   root.add_child(badge)
   pop.play(badge)
   pop.play(badge, true)
   if badge.scale != Vector2.ONE or pop.active.is_valid() or not is_equal_approx(pop.sample(1.0), 1.0):
    quit(1)
    return
   badge.scale = Vector2.ONE * pop.sample(t)
  elif kind == "motion":
   var slide = load("res://slide.gd").new()
   root.add_child(slide)
   var tile := ColorRect.new()
   root.add_child(tile)
   tile.size = Vector2(40, 40)
   tile.color = Color("e4bd78")
   var start := center - Vector2(75, 20)
   var end := center + Vector2(35, -20)
   slide.play(tile, start)
   slide.play(tile, end, true)
   if tile.position != end or slide.active.is_valid():
    quit(1)
    return
   tile.position = slide.sample(start, end, t)
   if not is_equal_approx(tile.position.x, start.x + 110.0 * smoothstep(0.0, 1.0, t)):
    quit(1)
    return
  else:
   var material := ShaderMaterial.new()
   material.shader = load("res://shimmer.gdshader" if kind == "shader" else "res://iris.gdshader")
   material.set_shader_parameter("progress", t)
   if material.shader == null or material.get_shader_parameter("progress") != t:
    quit(1)
    return
   plate.material = material
 if not check:
  await RenderingServer.frame_post_draw
  var image := root.get_texture().get_image()
  if image == null or image.is_empty() or image.save_png("res://preview.png") != OK:
   quit(1)
   return
 print("HF_EFFECT_OK ", kind)
 quit(0)
