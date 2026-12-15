extends SceneTree

# Load the shipped GLB at runtime, without an editor import or a Blender dependency.
var requested := 0
var interactive := false

func _input_event(event):
	if event is InputEventKey and event.pressed and not event.echo:
		match event.keycode:
			KEY_ESCAPE: quit()
			KEY_1: requested = 0
			KEY_2: requested = 1
			KEY_3: requested = 2
			KEY_SPACE: requested = (requested + 1) % 3
	if event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT:
		requested = (requested + 1) % 3

func _initialize():
	run.call_deferred()

func run():
	var doc = GLTFDocument.new()
	var state = GLTFState.new()
	if doc.append_from_file("res://desk.glb", state) != OK:
		quit(1)
		return
	var scene = doc.generate_scene(state)
	root.add_child(scene)
	var env = Environment.new()
	env.background_mode = Environment.BG_SKY
	env.sky = Sky.new()
	env.sky.sky_material = ProceduralSkyMaterial.new()
	env.ssao_enabled = true
	env.ssao_radius = 0.033
	env.ssao_intensity = 3.5
	env.tonemap_exposure = 0.77
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color("dce5ff")
	env.ambient_light_energy = 0.34
	env.tonemap_mode = Environment.TONE_MAPPER_ACES
	var world = WorldEnvironment.new()
	world.environment = env
	root.add_child(world)
	var sun = DirectionalLight3D.new()
	root.add_child(sun)
	sun.look_at(Vector3(0.78,-0.85,0.59),Vector3.UP)
	sun.light_color = Color("ffddb2")
	sun.light_energy = 1.42
	sun.light_angular_distance = 0.0
	sun.shadow_blur = 3.5
	sun.shadow_enabled = true
	sun.directional_shadow_max_distance = 1.0
	sun.directional_shadow_pancake_size = 0.65
	sun.directional_shadow_mode = DirectionalLight3D.SHADOW_ORTHOGONAL
	sun.shadow_bias = 0.001
	sun.shadow_normal_bias = 0.85
	var cam = Camera3D.new()
	root.add_child(cam)
	cam.near = 0.012
	cam.far = 4.0
	cam.attributes = CameraAttributesPractical.new()
	cam.attributes.dof_blur_far_enabled = true
	cam.attributes.dof_blur_far_distance = 0.435
	cam.attributes.dof_blur_far_transition = 0.22
	cam.attributes.dof_blur_amount = 0.045
	cam.fov = 35.0
	cam.position = Vector3(0.035,0.235,0.313)
	cam.look_at(Vector3(0.035,0.022,0),Vector3.UP)
	var wood = ShaderMaterial.new()
	var shader = Shader.new()
	shader.code = """
shader_type spatial;
varying vec3 p;
void vertex(){p=(MODEL_MATRIX*vec4(VERTEX,1.0)).xyz;}
float rnd(vec2 x){vec3 q=fract(x.xyx*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float noise(vec2 x){
 vec2 i=floor(x),f=fract(x); f=f*f*(3.-2.*f);
 return mix(mix(rnd(i),rnd(i+vec2(1,0)),f.x),mix(rnd(i+vec2(0,1)),rnd(i+1.),f.x),f.y);
}
void fragment(){
 vec2 uv=p.xz;
 uv.y+=.003*sin(uv.x*24.+sin(uv.y*30.))+.009*noise(uv*vec2(8.,13.));
 float n=noise(uv*vec2(6.,270.))*.65+noise(uv*vec2(41.,980.))*.35;
 float fine=noise(uv*vec2(115.,1600.));
 float r=length(p.xz)+.0006*noise(p.xz*570.);
 float faded=1.-smoothstep(.04,.045,r);
 float ring=1.-smoothstep(.0,.0007,abs(r-.042));
 ALBEDO=mix(vec3(.082,.036,.018),vec3(.36,.16,.07),n*n+.17*fine);
 ALBEDO*=1.-.23*faded-.42*ring;
 ALBEDO+=vec3(.025,.014,.01)*(1.-faded);
 ROUGHNESS=.51+fine*.22;
}
"""
	wood.shader = shader
	# Off-camera window bars shape the band of sunlight on the desk.
	for x in [-0.18,0.195,0.23]:
		var bar = MeshInstance3D.new()
		bar.mesh = BoxMesh.new()
		bar.mesh.size = Vector3(0.062 if x < 0 else 0.014,0.005,1.4)
		bar.position = Vector3(x-0.275,0.30,-0.21)
		bar.rotation.y = 0.51
		bar.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_SHADOWS_ONLY
		root.add_child(bar)
	var moving = []
	var ceramic = []
	for mesh in scene.find_children("*","MeshInstance3D",true,false):
		mesh.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_DOUBLE_SIDED
		if mesh.name.begins_with("Letter") or mesh.name.begins_with("Fold") or mesh.name.begins_with("Stamp") or mesh.name.begins_with("Seal"):
			mesh.position += Vector3(0.028,0,-0.025)
		if mesh.name.begins_with("ShadowOfTime"):
			mesh.hide()
		if mesh.name.begins_with("Board"):
			mesh.material_override = wood
		if mesh.name.begins_with("Cup") or mesh.name.begins_with("Saucer"):
			moving.append(mesh)
		if mesh.name.begins_with("Cup"):
			ceramic.append(mesh)
	if ceramic.size()<3 or moving.size()<=ceramic.size():
		printerr("Cup or saucer missing")
		quit(2)
		return
	interactive = "--interactive" in OS.get_cmdline_user_args()
	if interactive:
		var controls = Control.new()
		controls.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		root.add_child(controls)
		controls.gui_input.connect(_input_event)
		controls.focus_mode = Control.FOCUS_ALL
		controls.grab_focus()
		var lift := 0.0
		var previous = Time.get_ticks_msec()
		while true:
			await process_frame
			var now = Time.get_ticks_msec()
			var next = move_toward(lift, 1.0 if requested == 1 else 0.0, (now-previous)*0.0028)
			for mesh in moving:
				mesh.visible = requested != 2
			for mesh in ceramic:
				mesh.position += Vector3(-0.035,0.055,0.043)*(smoothstep(0.0,1.0,next)-smoothstep(0.0,1.0,lift))
			lift = next
			previous = now
	for view in ["desk","lift","cleared"]:
		if view=="lift":
			for mesh in ceramic:
				mesh.position+=Vector3(-0.035,0.055,0.043)
		if view=="cleared":
			for mesh in moving:
				mesh.hide()
		for i in 8:
			await process_frame
		var start = Time.get_ticks_usec()
		for i in 40:
			await RenderingServer.frame_post_draw
		var fps = 40000000.0 / max(1,Time.get_ticks_usec()-start)
		var frame = root.get_texture().get_image()
		if frame.save_png("res://"+view+".png") != OK:
			quit(3)
			return
		print(view," ",frame.get_size()," FPS sample ",fps)
	quit()
