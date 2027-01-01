import json,random,sys
# One drawing, four lights. Skies and lavender: a day / night theme by the same author.
# room.js mixes the pictures through the day and draws Clawd, the sun, the moon and the clouds on top.
PHASE=sys.argv[1]
L=dict(
 night=dict(sky=['#10133a','#1d1f56','#33307a','#5a4a9c'],city='#241f52',lit=.3,wall='#4a4478',frame='#8f82c4',key=('#8fa0ff',.45),fill=(.5,.52),haze='#161a3d',lamp=1.5),
 dawn=dict(sky=['#8a7fd0','#c79ad8','#ff9ec7','#ffd3b0'],city='#8a6aa8',lit=0,wall='#a890c8',frame='#e6d4f2',key=('#ffc0b0',.9),fill=(.8,.8),haze='#ffb8c8',lamp=.6),
 day=dict(sky=['#9cc4ff','#b9d4ff','#d6e2ff','#f4eefc'],city='#a9a4dc',lit=0,wall='#b4b0f2',frame='#fffaff',key=('#fff7ea',1.25),fill=(1.0,1.0),haze='#dfe4ff',lamp=0),
 dusk=dict(sky=['#4a3f8c','#8a5fa8','#e8829a','#ffb27a'],city='#4d3a78',lit=.2,wall='#7d68a4',frame='#c0a8d8',key=('#ff9a78',.8),fill=(.66,.66),haze='#b06a90',lamp=1.1),
)[PHASE]
W,H=480,160; random.seed(4); win=random.Random(7)
sh=[]
def b(id,plane,x,y,w,h,tone,**k): sh.append(dict(id=id,plane=plane,box=[x/W,y/H,w/W,h/H],tone=tone,**{**dict(form="flat",pattern="none",role="mass"),**k}))
def p(id,plane,pts,tone,**k): sh.append(dict(id=id,plane=plane,outline=[[x/W,y/H] for x,y in pts],tone=tone,**{**dict(form="flat",pattern="none",role="mass"),**k}))
# city behind the glass
for j,(y,h) in enumerate([(0,34),(34,26),(60,24),(84,30)]): b(f'sky{j}','sky',0,y,W,h,L['sky'][j],unlit=True,cast='none')
x=150; i=0
while x<350:
    w=random.choice([14,18,22,26]); h=random.randint(26,66); b(f"far{i}","city",x,104-h,w,h+6,L["city"],cast="none")
    for wx in range(x+3,x+w-3,5):
        for wy in range(104-h+5,98,7):
            if win.random()<L['lit']: b(f"lit{i}_{wx}_{wy}","city",wx,wy,2,3,"#f0c878",role="light",emis=70,cast="none")
    x+=w+random.choice([0,2,5]); i+=1
# wall with a wide window: four pieces round the opening
wall=dict(pattern={"kind":"boards","cell":.16},cast="none")
b("wallL","room",0,0,150,140,L["wall"],**wall); b("wallR","room",346,0,134,160,L["wall"],**wall)
b("wallT","room",150,0,196,14,L["wall"],cast="none"); b("wallB","room",150,104,196,36,L["wall"],cast="none")
for id,x,y,w,h in [("fl",148,12,4,94),("fr",344,12,4,94),("ft",148,12,200,4),("sill",144,102,208,5),("m1",213,14,3,90),("m2",280,14,3,90)]: b(id,"room",x,y,w,h,L["frame"],cast="none")
# shelf and books
b("shelf","room",372,62,84,4,"#7d5a44")
x=378
for j,c in enumerate(["#b8573f","#d0a04c","#5a7f9c","#6d8f5a","#8c5a86","#c8b48c","#b8573f","#5a7f9c","#6d8f5a"]):
    w=random.choice([4,5,6]); h=random.randint(14,22); b(f"book{j}","room",x,62-h,w,h,c); x+=w+(6 if j==4 else 0)
# server rack, left
b("rack","play",24,34,46,96,"#353a52",pattern={"kind":"panels","cell":.08})
for j in range(7): b(f"unit{j}","play",28,40+j*11,38,8,"#4a506c"); b(f"led{j}","play",31,43+j*11,2,2,["#7dfc9b","#f0a35e","#7dfc9b"][j%3],role="light",emis=100); b(f"led{j}b","play",36,43+j*11,2,2,"#88c0d0",role="light",emis=90)
# desk
b("desk","play",96,122,372,10,"#a8714a",pattern={"kind":"boards","cell":.05}); b("deskf","play",96,132,372,28,"#7a4f38",pattern={"kind":"boards","cell":.12})
b("floor","play",0,130,96,30,"#4b3d4a",pattern={"kind":"boards","cell":.08})
# monitor
b("stand","play",175,112,10,8,"#7d829a"); b("foot","play",166,119,28,3,"#9aa0b4"); b("mon","play",140,68,80,46,"#2c3046"); b("scr","play",144,72,72,37,"#12382f",role="light",emis=60)
for j,(x0,w,c) in enumerate([(149,18,"#8dfc9b"),(149,34,"#7fb0a0"),(153,26,"#93b7ff"),(153,44,"#7fb0a0"),(149,12,"#8dfc9b")]): b(f"code{j}","play",x0,77+j*6,w,2,c,role="light",emis=120)
b("cur","play",163,101,4,3,"#f4f1ea",role="light",emis=130)
b("keys","play",148,117,48,5,"#c6cada")
# papers
b("paper1","play",394,118,30,4,"#efe8d6"); b("paper2","play",397,114,26,4,"#d9d0ba")
# lamp
b("lb","play",364,118,22,4,"#8a3f34"); b("lp","play",373,82,3,37,"#b3543f"); p("shade","play",[(361,84),(368,66),(382,66),(389,84)],"#c96345",hero=True)
b("bulb","play",365,84,20,3,"#ffe6a8" if L["lamp"] else "#efe4cc",**(dict(role="light",emis=130) if L["lamp"] else {}))
# plant
b("pot","play",432,104,22,18,"#b3664a",form={"kind":"round","of":"cylinder"})
p("leaf1","play",[(443,106),(426,84),(424,72),(436,82),(444,98)],"#5f8f5a"); p("leaf2","play",[(442,106),(438,76),(444,58),(450,76),(447,106)],"#74a566"); p("leaf3","play",[(445,106),(452,86),(466,74),(463,90),(450,106)],"#5f8f5a")
json.dump({"size":[W,H],"scene":[1,1],"planes":["play",{"name":"room","depth":.3},{"name":"city","depth":.8}],"backdrop":True,"shapes":sh,
 "light":{"key":{"azimuth":130,"elevation":40,"behind":PHASE!="day","color":L["key"][0],"intensity":L["key"][1]},"fill":{"near":L["fill"][0],"far":L["fill"][1]},"haze":{"color":L["haze"],"from":.02,"to":.4},
 "lamps":([{"x":375/W,"y":92/H,"radius":L["lamp"],"color":"#ffb765","plane":"play"}] if L["lamp"] else [])+[{"x":180/W,"y":92/H,"radius":.5 if L["lamp"] else .2,"color":"#7dffc0","plane":"play"}],"mirrors":[]},
 "motion":[],"regions":[]},open("brief.json","w"))
