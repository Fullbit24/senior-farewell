#!/usr/bin/env bash
# Moderator tool: review RIP issues, then merge accepted ones into list.json.
# usage:
#   ./mod.sh list            # show open RIP issues
#   ./mod.sh accept <num>    # accept issue -> adds entries, closes it, commits+pushes
set -e
cd "$(dirname "$0")"
case "${1:-list}" in
  list)
    gh issue list -R Fullbit24/senior-grave --state open
    ;;
  accept)
    num=$2
    gh issue view "$num" -R Fullbit24/senior-grave --json title,body -q '.body' > /tmp/rip_$num.txt
    python3 - "$num" <<'EOF'
import json,sys,re
num=sys.argv[1]
txt=open(f'/tmp/rip_{num}.txt').read()
names=[n.strip() for n in re.search(r'names:\s*(.*)',txt).group(1).split('|') if n.strip()]
who=(re.search(r'by:\s*(.*)',txt) or [None,'anonymous'])[1].strip() or 'anonymous'
at=(re.search(r'at:\s*(.*)',txt) or [None,''])[1].strip()
data=json.load(open('list.json'))
data['entries'].append({"names":names,"by":who,"at":at})
json.dump(data,open('list.json','w'),ensure_ascii=False,indent=1)
counts={}
for e in data['entries']:
    for n in e['names']: counts[n]=counts.get(n,0)+1
json.dump(counts,open('counts.json','w'),ensure_ascii=False)
print('added:',names,'by',who)
EOF
    gh issue close "$num" -R Fullbit24/senior-grave -c "buried 🪦"
    git add list.json counts.json && git commit -qm "accept RIP #$num" && git push -q
    ;;
esac
