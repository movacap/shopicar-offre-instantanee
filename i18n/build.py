import json,re,glob
import os
HERE=os.path.dirname(os.path.abspath(__file__))
todo={i:s for i,s,f in json.load(open(os.path.join(HERE,'todo.json')))}
en={}
for f in sorted(glob.glob(os.path.join(HERE,'en_*.json'))): en.update({int(k):v for k,v in json.load(open(f)).items()})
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
# Textes ajoutés après l'extraction (français → anglais)
import os
xp=os.path.join(os.path.dirname(os.path.abspath(__file__)),'extra.json')
if os.path.exists(xp):
    for fr,en_t in json.load(open(xp)).items():
        fr=norm(fr)
        if '{}' in fr:
            parts=fr.split('{}'); rx='([\\s\\S]*?)'.join(re.escape(p) for p in parts)
            k=[0]
            def num2(m):
                k[0]+=1; return '$%d'%k[0]
            rules.append([rx,re.sub(r'\{\}',num2,en_t),len(fr)])
        else: exact[fr]=en_t
# Règles dynamiques ajoutées à la main
rules.append(['Identifié avec votre NIV : ([\\s\\S]*?)\\.', 'Identified with your VIN: $1.', 40])
rules.append(['Année entre 1981 et ([0-9]+)\\.', 'a year between 1981 and $1.', 30])
rules.append(['Entrez une année entre 1981 et ([0-9]+)\\.', 'Enter a year between 1981 and $1.', 41])
rules.sort(key=lambda r:-r[2])  # most specific first
js='/* Dictionnaire de la version anglaise (en-ca) de l\'app, généré à partir des textes français de index.html et des API.\n   exact : texte français → anglais. rules : gabarits avec parties variables ($1, $2…). Régénérer avec i18n/build.py. */\nwindow.I18N_EN = '+json.dumps({'exact':exact,'rules':[r[:2] for r in rules]},ensure_ascii=False,indent=0)+';\n'
open(os.path.join(HERE,'..','i18n-en.js'),'w').write(js)
print(len(exact),'exact,',len(rules),'rules')
