#!/bin/sh
# sheet.sh <columns> <shot> <shot> ...  joins screenshots into shots/sheet.png
c=$1; shift; cd "$(dirname "$0")/../shots" || exit 1
f=""; for n in "$@"; do f="$f $n.png"; done
magick montage $f -tile "$c"x -geometry 800x450+4+4 sheet.png 2>/dev/null; true
