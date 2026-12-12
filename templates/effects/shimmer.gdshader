shader_type canvas_item;
render_mode unshaded;

uniform vec4 highlight : source_color = vec4(0.44, 0.94, 0.87, 1.0);
uniform float progress : hint_range(0.0, 1.0) = 0.5;
uniform float width : hint_range(0.01, 0.35) = 0.15;

void fragment() {
 float axis = UV.x + 0.28 * (UV.y - 0.5);
 float center = mix(-0.5, 1.5, clamp(progress, 0.0, 1.0));
 float band = 1.0 - smoothstep(0.0, max(0.001, width), abs(axis - center));
 COLOR.rgb = mix(COLOR.rgb, highlight.rgb, band * highlight.a);
}
