shader_type canvas_item;

uniform float progress : hint_range(0.0, 1.0) = 0.0;
uniform vec4 rim : source_color = vec4(0.42, 0.95, 0.84, 1.0);
uniform float aspect : hint_range(0.1, 5.0) = 1.0;

void fragment() {
 vec2 scale = vec2(aspect, 1.0);
 float distance_uv = length((UV - 0.5) * scale);
 float radius = mix(-0.04, length(scale) * 0.5 + 0.04, progress);
 float edge = distance_uv - radius;
 float band = 1.0 - smoothstep(0.003, 0.027, abs(edge));
 COLOR.rgb = mix(COLOR.rgb, rim.rgb, band * rim.a);
 COLOR.a *= 1.0 - smoothstep(0.0, 0.022, edge);
}
