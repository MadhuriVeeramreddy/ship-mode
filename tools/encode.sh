#!/bin/bash
# Cut the keyed frames from tools/key.py into the three clips the app plays.
#
# Source is 192 frames @24fps. She enters and scales up to ~f16, travels left to ~f112,
# and has settled by f143. So f000-f143 is the arrival and f144-f191 is the idle bob.
#
#   fly-in   f000-f143 played at 50fps -> 2.9s. The source arrival is a sluggish 6s,
#            which is far too slow for something interrupting you.
#   hover    f144-f191 forward then backward. Ping-ponging makes the loop seam exact,
#            and means the clip always ends on f144's pose — which sits adjacent to
#            f143, so the fly-out picks up from it seamlessly too.
#   fly-out  f000-f143 reversed at 60fps -> 2.4s. She leaves faster than she arrives.
#
# Two ffmpeg traps in here, both learned the hard way:
#   * -auto-alt-ref 0 is required, or libvpx-vp9's alt-ref frames corrupt the alpha plane.
#   * -frames:v is an OUTPUT limit, so any filter that changes frame count (reverse,
#     concat) has to be bounded with trim on the input side instead, or you silently
#     get the wrong 144 frames.
set -euo pipefail
cd "$(dirname "$0")/.."
IN="tools/frames"
OUT="app/assets"

[ -d "$IN" ] || { echo "run tools/key.py first" >&2; exit 1; }
mkdir -p "$OUT"

VP9=(-c:v libvpx-vp9 -pix_fmt yuva420p -auto-alt-ref 0 -b:v 0 -crf 28 -row-mt 1 -an -y)

ffmpeg -v error -framerate 50 -start_number 0 -i "$IN/f%04d.png" \
  -vf "trim=end_frame=144,setpts=PTS-STARTPTS,scale=640:360:flags=lanczos" \
  "${VP9[@]}" "$OUT/fly-in.webm"

ffmpeg -v error -framerate 24 -start_number 144 -i "$IN/f%04d.png" \
  -filter_complex "scale=640:360:flags=lanczos,split[a][b];[b]reverse,trim=start_frame=1,setpts=PTS-STARTPTS[r];[a][r]concat=n=2:v=1" \
  "${VP9[@]}" "$OUT/hover.webm"

ffmpeg -v error -framerate 60 -start_number 0 -i "$IN/f%04d.png" \
  -vf "trim=end_frame=144,setpts=PTS-STARTPTS,scale=640:360:flags=lanczos,reverse" \
  "${VP9[@]}" "$OUT/fly-out.webm"

ffmpeg -v error -i "$IN/f0144.png" -vf "scale=320:180:flags=lanczos" -y "$OUT/hover-poster.png"

for f in "$OUT"/*.webm; do
  printf "%-24s %s  %ss\n" "$(basename "$f")" \
    "$(ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0 "$f")" \
    "$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$f")"
done

# ffprobe reports yuv420p because WebM keeps alpha in a side channel; alpha_mode=1 is
# the thing to check, and only libvpx-vp9 decodes it back on the command line.
echo "alpha_mode: $(ffprobe -v error -show_entries stream_tags=alpha_mode -of csv=p=0 "$OUT/hover.webm")"
