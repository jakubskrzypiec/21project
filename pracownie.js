(()=>{
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
const noHover=matchMedia('(hover: none)').matches;

/* ---------- karuzela realizacji ---------- */
const car=document.querySelector('[data-car]');
if(car){
  const track=car.querySelector('.car-track');
  const all=[...track.children];
  const prev=car.querySelector('.car-prev'),next=car.querySelector('.car-next');
  const cnt=car.querySelector('.car-count b'),tot=car.querySelector('.car-total');
  const bar=car.querySelector('.car-bar i');
  const filterBtns=[...document.querySelectorAll('.car-filters [data-filter]')];
  const DELAY=5000;
  let items=all,idx=0,timer=null,hovering=false,inView=false;

  const perView=()=>innerWidth<=700?1:innerWidth<=1100?2:3;
  const maxIdx=()=>Math.max(0,items.length-perView());
  const pad=n=>String(n).padStart(2,'0');

  const loadVideo=v=>{if(!v.src&&v.dataset.src){v.src=v.dataset.src}};
  const play=slide=>{const v=slide.querySelector('video');if(!v)return;loadVideo(v);v.currentTime=0;const p=v.play();if(p)p.then(()=>slide.classList.add('is-playing')).catch(()=>{});else slide.classList.add('is-playing')};
  const stop=slide=>{const v=slide.querySelector('video');slide.classList.remove('is-playing');if(v&&!v.paused)v.pause()};

  function render(){
    const step=items[0]?items[0].getBoundingClientRect().width+parseFloat(getComputedStyle(track).columnGap||0):0;
    if(idx>maxIdx())idx=0;
    track.style.transform=`translateX(${-idx*step}px)`;
    cnt.textContent=pad(items.length?idx+1:0);tot.textContent=pad(items.length);
    const pv=perView();const single=items.length<=pv;prev.disabled=next.disabled=single;
    items.forEach((el,i)=>{const vis=i>=idx&&i<idx+pv;el.classList.toggle('is-vis',vis);el.inert=!vis;if(!vis)stop(el)});
    if(noHover){const first=items[idx];items.forEach(el=>{if(el!==first)stop(el)});if(first&&inView)play(first)}
  }
  function restartBar(){
    bar.style.transition='none';bar.style.width='0';
    if(reduce||hovering||!inView||items.length<=perView())return;
    void bar.offsetWidth;bar.style.transition=`width ${DELAY}ms linear`;bar.style.width='100%';
  }
  function schedule(){clearTimeout(timer);restartBar();if(reduce||hovering||!inView||document.hidden||items.length<=perView())return;timer=setTimeout(()=>go(idx+1,true),DELAY)}
  function go(i,auto){const m=maxIdx();idx=i>m?0:i<0?m:i;render();schedule()}

  prev.addEventListener('click',()=>go(idx-1));
  next.addEventListener('click',()=>go(idx+1));

  // najechanie: nagranie strony leci w dół, karuzela stoi
  all.forEach(slide=>{
    const media=slide.querySelector('.slide-media');
    if(!noHover){
      media.addEventListener('mouseenter',()=>play(slide));
      media.addEventListener('mouseleave',()=>stop(slide));
    }
    media.addEventListener('focus',()=>play(slide));
    media.addEventListener('blur',()=>stop(slide));
  });
  car.addEventListener('mouseenter',()=>{hovering=true;schedule()});
  car.addEventListener('mouseleave',()=>{hovering=false;schedule()});
  car.addEventListener('focusin',()=>{hovering=true;schedule()});
  car.addEventListener('focusout',e=>{if(!car.contains(e.relatedTarget)){hovering=false;schedule()}});

  // przesunięcie palcem
  let sx=null,sy=null;
  track.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse')return;sx=e.clientX;sy=e.clientY});
  track.addEventListener('pointerup',e=>{if(sx===null)return;const dx=e.clientX-sx,dy=e.clientY-sy;sx=null;if(Math.abs(dx)>40&&Math.abs(dx)>Math.abs(dy))go(idx+(dx<0?1:-1))});
  track.addEventListener('pointercancel',()=>{sx=null});

  // klawiatura
  car.addEventListener('keydown',e=>{if(e.key==='ArrowRight'){go(idx+1)}else if(e.key==='ArrowLeft'){go(idx-1)}});

  // filtry
  function applyFilter(g){
    filterBtns.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.filter===g)));
    all.forEach(el=>{const show=g==='all'||el.dataset.group===g;el.hidden=!show;if(!show)stop(el)});
    items=all.filter(el=>!el.hidden);idx=0;render();schedule();
  }
  filterBtns.forEach(b=>b.addEventListener('click',()=>applyFilter(b.dataset.filter)));
  document.querySelectorAll('.group[data-filter]').forEach(a=>a.addEventListener('click',e=>{
    e.preventDefault();applyFilter(a.dataset.filter);
    document.getElementById('portfolio').scrollIntoView({behavior:reduce?'auto':'smooth',block:'start'});
  }));

  const io=new IntersectionObserver(es=>es.forEach(e=>{inView=e.isIntersecting;render();schedule()}),{threshold:.25});
  io.observe(car);
  document.addEventListener('visibilitychange',schedule);
  let rt;addEventListener('resize',()=>{clearTimeout(rt);rt=setTimeout(()=>{render();schedule()},150)});
  render();
}

/* ---------- spacery 3D ---------- */
const walk=document.querySelector('.walk3d');
if(walk){
  const tabs=[...walk.querySelectorAll('[data-walk]')];
  const vids=[...walk.querySelectorAll('.walk-video')];
  const caps=[...walk.querySelectorAll('[data-cap]')];
  let cur=0,seen=false;
  const playCur=()=>{if(reduce||!seen)return;const v=vids[cur];v.preload='auto';const p=v.play();if(p)p.catch(()=>{})};
  function show(i){
    cur=i;
    tabs.forEach((t,j)=>t.setAttribute('aria-selected',String(j===i)));
    vids.forEach((v,j)=>{v.classList.toggle('is-on',j===i);if(j!==i){v.pause();v.currentTime=0}});
    caps.forEach((c,j)=>{c.hidden=j!==i});
    playCur();
  }
  tabs.forEach((t,i)=>t.addEventListener('click',()=>show(i)));
  new IntersectionObserver(es=>es.forEach(e=>{seen=e.isIntersecting;if(seen)playCur();else vids.forEach(v=>v.pause())}),{threshold:.3}).observe(walk.querySelector('.walk-frame'));
}
})();
