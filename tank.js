import * as T from '/three.js';
const $=id=>document.getElementById(id);
const host=$('tank');
try { aquarium(); } catch(error) { host.textContent='无法启动 3D 鱼缸，请在启用硬件加速的浏览器中打开。';console.error(error); }
function aquarium(){
  const scene=new T.Scene();
  scene.background=new T.Color('#071c25');
  scene.fog=new T.FogExp2('#0a3038',.031);
  const camera=new T.PerspectiveCamera(42,1,.1,80);
  const renderer=new T.WebGLRenderer({antialias:true});
  renderer.setPixelRatio(Math.min(2,devicePixelRatio));
  host.append(renderer.domElement);
  scene.add(new T.HemisphereLight('#defaff','#36493a',2.05));
  const light=new T.DirectionalLight('#c5fff2',3);light.position.set(-3,8,3);scene.add(light);
  const group=new T.Group();scene.add(group);
  const mesh=(geometry,color)=>new T.Mesh(geometry,new T.MeshStandardMaterial({color,roughness:.72}));
  const floor=mesh(new T.BoxGeometry(8,.28,4.6),'#b39873');floor.position.y=-1.75;group.add(floor);
  const frame=new T.LineSegments(new T.EdgesGeometry(new T.BoxGeometry(8,3.85,4.6)),new T.LineBasicMaterial({color:'#79bfbf',transparent:true,opacity:.5}));
  frame.position.y=.24;group.add(frame);
  const surface=new T.Mesh(new T.PlaneGeometry(8,4.6),new T.MeshPhysicalMaterial({color:'#55c9b7',transparent:true,opacity:.15,side:T.DoubleSide,depthWrite:false}));
  surface.rotation.x=-Math.PI/2;surface.position.y=1.91;group.add(surface);
  const fish=[], decors=[], pellets=[];
  const palette={'孔雀鱼':'#ffa756','安德勒孔雀鱼':'#fa667e','霓虹灯鱼':'#37cafa','斑马鱼':'#c7bbff','孔雀鱼杂交后代':'#e58ad6'};
  const controls=['air','filter','heater','temp','minerals'];
  const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
  let water={temp:24,oxygen:7.7,nh3:0,no2:0,no3:5,minerals:85,bacteria:.6};
  let selected, az=.42, el=.24, radius=12, drag, simTime=0, lastSave=0;
  let saved;
  try{saved=JSON.parse(localStorage.getItem('soundstage-tank-v1'));}catch{}
  function addFish(species,traits={}){
    if(fish.length>=40)return;
    const f=new T.Group(), color=palette[species];
    const body=mesh(new T.SphereGeometry(1,20,12),color);body.scale.set(.32,.125,.09);f.add(body);
    const tail=mesh(new T.ConeGeometry(.18,.29,3),color);tail.rotation.z=-Math.PI/2;tail.scale.z=.25;tail.position.x=-.36;f.add(tail);
    for(const side of [-1,1]){
      const eye=mesh(new T.SphereGeometry(.029,10,8),'#10202b');eye.position.set(.21,.035,side*.074);f.add(eye);
    }
    f.position.set(Math.random()*6-3,Math.random()*2-.7,Math.random()*3-1.5);group.add(f);
    fish.push({f,tail,species,sex:Math.random()<.5?'雄':'雌',age:32,health:100,hunger:.25,cooldown:0,...traits,phase:Math.random()*7});
  }
  function addDecor(kind,x=Math.random()*6-3,z=Math.random()*3-1.5){
    if(decors.length>=36)return;
    const o=new T.Group();
    if(kind==='岩石'){
      for(let i=0;i<4;i++){const rock=mesh(new T.DodecahedronGeometry(.38+i*.06),i%2?'#435a56':'#617877');rock.position.set((i-1.5)*.25,.24,-i*.07);rock.scale.set(1,.7+i*.12,.85);o.add(rock);}
    }else if(kind==='沉木'){
      for(let i=0;i<4;i++){const branch=mesh(new T.CylinderGeometry(.07,.15,1.35,7),'#654331');branch.rotation.z=.52-i*.48;branch.position.set((i-1.5)*.3,.5,0);o.add(branch);}
    }else{
      for(let i=0;i<12;i++){
        const blade=mesh(new T.SphereGeometry(1,12,8),i%2?'#39845b':'#67a96a');
        blade.scale.set(.045,.42+(i%4)*.12,.16);blade.position.set(Math.sin(i)*.32,.42+(i%4)*.13,Math.cos(i)*.24);blade.rotation.z=Math.sin(i*2)*.65;o.add(blade);
      }
    }
    o.position.set(x,-1.58,z);o.userData.kind=kind;group.add(o);decors.push(o);return o;
  }
  if(saved){
    Object.assign(water,saved.water);
    saved.fish.forEach(({species,...traits})=>addFish(species,traits));
    saved.decors.forEach(({kind,x,z})=>addDecor(kind,x,z));
    for(const id of controls){const el=$(id);if(el.type==='checkbox')el.checked=!!saved.controls[id];else el.value=saved.controls[id];}
  }else{
    Object.keys(palette).slice(0,4).forEach(species=>{addFish(species,{sex:'雌'});addFish(species,{sex:'雄'});});
    addDecor('岩石',-2,.1);addDecor('沉木',1.8,-.7);addDecor('水草',-2.4,-1.1);addDecor('水草',2.6,1);
  }
  const equipment=[
    ['filter',mesh(new T.BoxGeometry(.33,.9,.32),'#233638'),new T.Vector3(3.6,.76,-2)],
    ['heater',mesh(new T.CylinderGeometry(.09,.09,1.26,12),'#354849'),new T.Vector3(3.1,-.36,-2)],
    ['air',mesh(new T.CylinderGeometry(.23,.23,.12,14),'#789899'),new T.Vector3(-3.44,-1.5,-1.5)]
  ];
  for(const [,device,position] of equipment){device.position.copy(position);group.add(device);}
  host.tabIndex=0;
  host.onkeydown=e=>{
    const direction={ArrowLeft:[-.11,0],ArrowRight:[.11,0],ArrowUp:[0,.11],ArrowDown:[0,-.11]}[e.key];
    if(!direction)return;
    e.preventDefault();az+=direction[0];el+=direction[1];
  };
  const bubbles=[];
  for(let i=0;i<24;i++){
    const b=mesh(new T.SphereGeometry(.035+(i%4)*.01,8,6),'#c6f7f5');
    b.position.set(-3.4+Math.sin(i)*.15,-1.5+i*.14,-1.5);group.add(b);bubbles.push(b);
  }
  $('addFish').onclick=()=>addFish($('fish').value);
  $('addDecor').onclick=()=>{selected=addDecor($('decor').value)||selected;};
  $('removeDecor').onclick=()=>{if(selected){group.remove(selected);selected.traverse(node=>{node.geometry?.dispose();node.material?.dispose();});decors.splice(decors.indexOf(selected),1);selected=null;}};
  $('dose').onclick=()=>{water.minerals+=clamp(Number($('minerals').value)||0,0,50);};
  $('water').onclick=()=>{for(const key of ['nh3','no2','no3'])water[key]*=.75;water.oxygen=water.oxygen*.75+2;water.minerals=water.minerals*.75+20;water.temp=water.temp*.75+6;};
  $('feed').onclick=()=>{
    for(let i=0;i<8&&pellets.length<60;i++){
      const p=mesh(new T.SphereGeometry(.042,8,6),'#d39e5a');p.position.set(Math.random()*5-2.5,1.8,Math.random()*3-1.5);group.add(p);pellets.push({p,age:0});
    }
  };
  const ray=new T.Raycaster(), floorPlane=new T.Plane(new T.Vector3(0,1,0),1.58);
  const cast=e=>{
    const box=host.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2((e.clientX-box.left)/box.width*2-1,1-(e.clientY-box.top)/box.height*2),camera);
  };
  host.onpointerdown=e=>{
    drag={x:e.clientX,y:e.clientY,id:e.pointerId,move:e.shiftKey};host.setPointerCapture(e.pointerId);
    if(e.shiftKey){cast(e);const hit=ray.intersectObjects(decors,true)[0];selected=hit?.object.parent;}
  };
  host.onpointermove=e=>{
    if(drag?.id!==e.pointerId)return;
    if(drag.move&&selected){
      cast(e);const point=ray.ray.intersectPlane(floorPlane,new T.Vector3());
      if(point)selected.position.set(clamp(point.x,-3.4,3.4),-1.58,clamp(point.z,-1.85,1.85));
    }else if(!drag.move){
      az-=(e.clientX-drag.x)*.009;el+=(e.clientY-drag.y)*.009;
    }
    drag.x=e.clientX;drag.y=e.clientY;
  };
  host.onlostpointercapture=()=>{drag=null;};
  host.onwheel=e=>{e.preventDefault();radius=clamp(radius+e.deltaY*.009,6,19);};
  function frameTime(now){
    const dt=Math.min(.05,(now-(frameTime.last||now))/1000);frameTime.last=now;
    simTime+=dt;
    const saturation=8.3-(water.temp-24)*.16;
    const target=$('heater').checked?clamp(Number($('temp').value)||25,18,32):22;
    water.temp+=(target-water.temp)*dt*.013;
    water.oxygen=clamp(water.oxygen+((saturation-water.oxygen)*($('air').checked?.14:.035)-fish.length*.0016)*dt,0,12);
    water.bacteria=clamp(water.bacteria+(($('filter').checked?1:.35)-water.bacteria)*dt*.006,0,1);
    const nitrify=water.bacteria*clamp(water.oxygen/7,0,1)*.15;
    water.nh3+=(fish.length*.00045+pellets.filter(p=>p.age>9).length*.001-water.nh3*nitrify)*dt;
    water.no2+=(water.nh3*nitrify-water.no2*nitrify*.78)*dt;
    water.no3+=water.no2*nitrify*.78*dt;
    for(const f of [...fish]){
      f.age+=dt/12;f.hunger=clamp(f.hunger+dt*.00025,0,1);f.cooldown=Math.max(0,f.cooldown-dt);
      const stressed=water.oxygen<4||water.nh3>.5||water.no2>.55||water.temp<19||water.temp>30||water.minerals>320||f.hunger>.98;
      f.health=clamp(f.health+(stressed?-.24:.18)*dt,0,100);
      if(f.health===0){group.remove(f.f);f.f.traverse(node=>{node.geometry?.dispose();node.material?.dispose();});fish.splice(fish.indexOf(f),1);continue;}
      const angle=simTime*.29+f.phase;
      const target=new T.Vector3(Math.sin(angle)*3.38,Math.sin(angle*1.7+f.phase)*1.46,Math.cos(angle+f.phase)*1.8);
      if(f.hunger>.32&&pellets.length)target.copy(pellets[0].p.position);
      const direction=target.sub(f.f.position);
      if(direction.lengthSq()>.002){
        f.f.rotation.y=Math.atan2(-direction.z,direction.x);
        f.f.position.addScaledVector(direction,Math.min(1,dt*.8));
      }
      f.tail.rotation.y=Math.sin(simTime*16+f.phase)*.45;
      f.f.scale.setScalar(clamp(f.age/32,.35,1));
      if(f.hunger>.32&&pellets[0]?.p.position.distanceTo(f.f.position)<.23){
        const eaten=pellets.shift().p;group.remove(eaten);eaten.geometry.dispose();eaten.material.dispose();f.hunger=Math.max(0,f.hunger-.36);water.nh3+=.004;
      }
      if(f.sex==='雌'&&f.age>=32&&f.health>85&&f.hunger<.4&&f.cooldown===0&&simTime>60&&Math.random()<dt*.019){
        const mate=fish.find(m=>m.sex==='雄'&&m.age>=32&&m.health>85&&(m.species===f.species||(['孔雀鱼','安德勒孔雀鱼'].includes(m.species)&&['孔雀鱼','安德勒孔雀鱼'].includes(f.species))));
        if(mate&&fish.length<40){addFish(mate.species===f.species?f.species:'孔雀鱼杂交后代',{age:0});f.cooldown=95;}
      }
    }
    for(let i=pellets.length-1;i>=0;i--){
      const item=pellets[i];item.age+=dt;item.p.position.y=Math.max(-1.51,item.p.position.y-dt*.44);
      if(item.age>25){group.remove(item.p);item.p.geometry.dispose();item.p.material.dispose();pellets.splice(i,1);water.nh3+=.012;}
    }
    for(const [id,device] of equipment)device.visible=document.getElementById(id).checked;
    for(const b of bubbles){b.visible=$('air').checked;b.position.y+=dt*.75;if(b.position.y>1.89)b.position.y=-1.5;}
    camera.position.set(radius*Math.sin(az)*Math.cos(el),radius*Math.sin(el),radius*Math.cos(az)*Math.cos(el));
    camera.up.set(-Math.sin(az)*Math.sin(el),Math.cos(el),-Math.cos(az)*Math.sin(el));camera.lookAt(0,0,0);
    const w=host.clientWidth,h=host.clientHeight;
    if(renderer.domElement.clientWidth!==w||renderer.domElement.clientHeight!==h||camera.aspect!==w/h){renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}
    renderer.render(scene,camera);
    if(now-lastSave>1000){
      lastSave=now;
      $('metrics').textContent=water.temp.toFixed(1)+' °C  ·  溶氧 '+water.oxygen.toFixed(1)+' mg/L  ·  氨 '+water.nh3.toFixed(2)+'  ·  亚硝酸盐 '+water.no2.toFixed(2)+'  ·  硝酸盐 '+water.no3.toFixed(1)+'  ·  矿物质 '+water.minerals.toFixed(0)+' mg/L  ·  '+fish.length+' 尾';
      const state={water,fish:fish.map(({species,sex,age,health,hunger,cooldown})=>({species,sex,age,health,hunger,cooldown})),decors:decors.map(o=>({kind:o.userData.kind,x:o.position.x,z:o.position.z})),controls:Object.fromEntries(controls.map(id=>[id,$(id).type==='checkbox'?$(id).checked:$(id).value]))};
      try{localStorage.setItem('soundstage-tank-v1',JSON.stringify(state));}catch{}
    }
    requestAnimationFrame(frameTime);
  }
  requestAnimationFrame(frameTime);
}




