#!/bin/sh
# perf.sh <query> <WxH>  measures full GPU frame time in every area, in busy moments picked by the bot.
q="$1"; export SIZE="${2:-1280x720}"
set -- 
for a in 0 1 2 3 4; do
  c="g.area===$a&&g.enemies.filter(e=>e.state==='combat').length>1&&g.time>5"
  [ $a = 3 ] && c="g.area===3&&g.boss.state==='burst'"
  set -- "$@" - "const s=await __bot((g)=>$c); __rw.game.player.invuln=1e9; const r=await __rate(); return ['area $a',r]" 20
done
node "$(dirname "$0")/shot.ts" "?bot$q" "$@"
