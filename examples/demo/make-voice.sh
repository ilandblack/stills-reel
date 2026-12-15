#!/bin/sh
# Makes the demo voice-over and its word timings locally (macOS `say` + Whisper), for reel-voice.json.
# The audio is not shipped in the repository: generate it, or record your own and keep the same file names.
set -e
cd "$(dirname "$0")"
mkdir -p vo
say -v Daniel -o vo/vo.aiff "Four still frames. One small JSON file. Listen: the cuts land on the words, and the bubbles pop right on time."
ffmpeg -loglevel error -y -i vo/vo.aiff -ar 48000 vo/vo.m4a
rm vo/vo.aiff
# any Whisper with word timestamps works; this one runs locally on Apple silicon
mlx_whisper vo/vo.m4a --model mlx-community/whisper-large-v3-turbo --language en --word-timestamps True -f json -o vo
mv vo/vo.json vo/vo.words.json
