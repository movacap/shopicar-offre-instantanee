import json,re,glob
todo={i:s for i,s,f in json.load(open('todo.json'))}
en={}
for f in sorted(glob.glob('en_*.json')): en.update({int(k):v for k,v in json.load(open(f)).items()})
norm=lambda t: re.sub(r'\s+',' ',t).strip()
exact={}; rules=[]
for i,en_t in sorted(en.items()):
    fr=norm(todo[i])
    if '{}' not in fr:
        exact[fr]=en_t; continue
    parts=fr.split('{}')
    if not ''.join(parts).strip(' ·:,.()'): continue
    rx='([\\s\\S]*?)'.join(re.escape(p) for p in parts)
    k=[0]
    def num(m):
        if m.group(1): return '$'+m.group(1)
        k[0]+=1; return '$%d'%k[0]
    out=re.sub(r'\{(\d)?\}',num,en_t)
    rules.append([rx,out,len(fr)])
rules.sort(key=lambda r:-r[2])  # most specific first
js='/* Dictionnaire de la version anglaise (en-ca) de l\'app, généré à partir des textes français de index.html et des API.\n   exact : texte français → anglais. rules : gabarits avec parties variables ($1, $2…). Régénérer avec i18n/build.py. */\nwindow.I18N_EN = '+json.dumps({'exact':exact,'rules':[r[:2] for r in rules]},ensure_ascii=False,indent=0)+';\n'
open('/home/claude/shopicar-offre-instantanee/i18n-en.js','w').write(js)
print(len(exact),'exact,',len(rules),'rules')
