import { APP_THEME_STORAGE_KEY, LANDING_CSS_VARS } from '../../lib/theme/constants';
import {
  DEFAULT_PALETTE_KEY,
  PALETTE_APPEARANCE,
  PALETTE_CSS_CACHE_KEY,
  PALETTE_KEY_SET,
  PALETTE_STORAGE_KEY,
  getPaletteAppearance,
} from '../../lib/theme/palettes';
import { instanceBrand } from '../../lib/brand/config';
import { darkTokens, lightTokens } from '../../lib/theme/tokens';
import { FONT_STACKS, FONT_STORAGE_KEY, SYSTEM_STACK } from '../../lib/theme/fonts';
import {
  FONT_FILES_VERSION,
  FONT_PAINT_STORAGE_KEY,
  PERSONAL_FONT_PATHS,
  WEIGHT_VARIABLES,
  type FontPaint,
} from '../../lib/theme/fontPaint';
import { FONT_KEY_PATTERN } from '../../lib/theme/fontWeights';
import {
  CHAT_RAIL_EXPANDIDA_KEY,
  CHAT_RAIL_RESERVA_CLASS,
  CHAT_RAIL_RESERVA_EXPANDIDA_CLASS,
  CHAT_RAIL_RESERVA_KEY,
} from '../../lib/chat/rail';

/**
 * `serverPaint`: font of the signed-in person when it is a Google family. It covers the first visit
 * on a new device; afterwards the measured copy in localStorage is used.
 */
export function buildInitScript(serverPaint: FontPaint | null = null): string {
  const light = JSON.stringify(lightTokens);
  const dark = JSON.stringify(darkTokens);
  const paletteKeys = JSON.stringify(Array.from(PALETTE_KEY_SET));
  const appearance = JSON.stringify(
    instanceBrand()
      ? {
          ...PALETTE_APPEARANCE,
          [DEFAULT_PALETTE_KEY]: {
            light: getPaletteAppearance(DEFAULT_PALETTE_KEY, 'light'),
            dark: getPaletteAppearance(DEFAULT_PALETTE_KEY, 'dark'),
          },
        }
      : PALETTE_APPEARANCE
  );
  const landingVars = JSON.stringify(LANDING_CSS_VARS);
  const fontStacks = JSON.stringify(FONT_STACKS);

  return `(function(){
try{
var k='${APP_THEME_STORAGE_KEY}';
var landing=location.pathname==='/';
var t=landing?'light':localStorage.getItem(k);
if(t!=='dark'&&t!=='light')t='light';
var r=document.documentElement;
var tokens=t==='dark'?${dark}:${light};
r.setAttribute('data-theme',t);
r.setAttribute('data-mantine-color-scheme',t);
r.classList.toggle('dark',t==='dark');
r.style.colorScheme=t;
if(landing)r.setAttribute('data-landing','true');else r.removeAttribute('data-landing');
var pk='${PALETTE_STORAGE_KEY}';
var p=landing?'${DEFAULT_PALETTE_KEY}':localStorage.getItem(pk);
var isCustom=!landing&&typeof p==='string'&&/^custom:#[0-9a-fA-F]{6}(:#[0-9a-fA-F]{6})?$/.test(p);
if(!isCustom&&${paletteKeys}.indexOf(p)===-1)p='${DEFAULT_PALETTE_KEY}';
var cached=null;
try{var cc=JSON.parse(localStorage.getItem('${PALETTE_CSS_CACHE_KEY}')||'null');if(cc&&cc.key===p&&cc[t])cached=cc[t];}catch(e){}
r.setAttribute('data-palette',p);
var map={
  '--app-bg':tokens.bg,
  '--app-surface':tokens.surface,
  '--app-surface-raised':tokens.surfaceRaised,
  '--app-header':tokens.header,
  '--app-text':tokens.text,
  '--app-text-muted':tokens.textMuted,
  '--app-border':tokens.border,
  '--app-border-subtle':tokens.borderSubtle,
  '--chart-text':tokens.chartText,
  '--chart-grid':tokens.chartGrid,
  '--chart-panel':tokens.chartPanel,
  '--chart-tooltip-bg':tokens.chartTooltipBg,
  '--app-accent':tokens.accent,
  '--app-card-shadow':tokens.cardShadow,
  '--background':tokens.bg,
  '--foreground':tokens.text,
  '--surface':tokens.surface
};
for(var q in map){if(map[q])r.style.setProperty(q,map[q]);}
if(landing){
  var lv=${landingVars};
  for(var lk in lv){if(lv[lk])r.style.setProperty(lk,lv[lk]);}
}else{
var APP=${appearance};
// Exact values computed by React on the last visit (free color themes are computed in JS).
if(cached){for(var cv in cached){if(cached[cv])r.style.setProperty(cv,cached[cv]);}}
var pa=cached?null:(APP[isCustom?'${DEFAULT_PALETTE_KEY}':p]||APP['${DEFAULT_PALETTE_KEY}'])[t];
if(pa){
  var pmap={
    '--app-bg':pa.bg,
    '--background':pa.bg,
    '--mantine-color-body':pa.bg,
    '--app-surface':pa.surface,
    '--surface':pa.surface,
    '--app-surface-raised':pa.surfaceRaised,
    '--surface-muted':pa.surfaceRaised,
    '--app-header':pa.header,
    '--app-accent':pa.accent,
    '--app-accent-hover':pa.accentHover,
    '--mantine-color-anchor':pa.accent
  };
  for(var m in pmap){if(pmap[m])r.style.setProperty(m,pmap[m]);}
}
var FS=${fontStacks};
var sp=${JSON.stringify(serverPaint).replace(/</g, '\\u003c')};
var fk=sp?sp.key:localStorage.getItem('${FONT_STORAGE_KEY}');
var fm=typeof fk==='string'?${String(FONT_KEY_PATTERN)}.exec(fk):null;
if(fm&&fm[1]&&Object.prototype.hasOwnProperty.call(FS,fm[1])){r.style.setProperty('--font-sans',FS[fm[1]]);r.setAttribute('data-font',fm[1]);}
// Google families and weights: only inside the application, and only values with the expected shape.
if(fm&&(fm[2]||fm[3])&&${String(PERSONAL_FONT_PATHS)}.test(location.pathname)){
  var fp=null;
  try{fp=JSON.parse(localStorage.getItem('${FONT_PAINT_STORAGE_KEY}')||'null');}catch(e){}
  if(!fp||fp.key!==fk)fp=sp;
  var fw=fp&&fp.weights,ok=!!fw&&fw.length===4;
  for(var wi=0;ok&&wi<4;wi++)ok=/^[3-9]00$/.test(String(fw[wi]));
  if(ok&&fm[2]){
    ok=fp.family===fm[2]&&/^(sans-serif|serif|monospace|cursive)$/.test(fp.generic)&&fp.faces.length>0;
    for(var fi=0;ok&&fi<fp.faces.length;fi++)ok=/^(variable|[3-9]00)$/.test(fp.faces[fi][0])&&/^[3-9]00( [3-9]00)?$/.test(fp.faces[fi][1]);
    if(ok){
      var addFace=function(id,css){var st=document.createElement('style');st.setAttribute('data-ui-font',fm[2]+'/'+id);st.textContent=css;document.head.appendChild(st);};
      fp.faces.forEach(function(f){addFace(f[0],'@font-face{font-family:"'+fm[2]+'";src:url("/api/ui-fonts/'+encodeURIComponent(fm[2])+'/'+f[0]+'?v=${FONT_FILES_VERSION}") format("woff2");font-weight:'+f[1]+';font-display:swap}');});
      if(typeof fp.fallbackSize==='number')addFace('fallback','@font-face{font-family:"'+fm[2]+' fallback";src:local("Arial");size-adjust:'+fp.fallbackSize+'%}');
      r.style.setProperty('--font-sans','"'+fm[2]+'", "'+fm[2]+' fallback", '+(fp.generic==='sans-serif'?'':fp.generic+', ')+'${SYSTEM_STACK}');
      r.setAttribute('data-font','google');
      if(fp.equalDigits===false)r.style.setProperty('--font-amount','${SYSTEM_STACK}');
    }
  }
  if(ok){${JSON.stringify(WEIGHT_VARIABLES)}.forEach(function(n,i){r.style.setProperty(n,String(fw[i]));});r.setAttribute('data-fw',String(fw[0]));}
}
if(/^\\/(dashboard|process|profile)(\\/|$)/.test(location.pathname)&&localStorage.getItem('${CHAT_RAIL_RESERVA_KEY}')==='1'&&window.matchMedia('(min-width: 769px)').matches){r.classList.add('${CHAT_RAIL_RESERVA_CLASS}');if(localStorage.getItem('${CHAT_RAIL_EXPANDIDA_KEY}')==='1')r.classList.add('${CHAT_RAIL_RESERVA_EXPANDIDA_CLASS}');}
}
}catch(e){}
})();`;
}

/** Aplica el tema guardado antes de hidratar React */
export function ThemeInitScript({ fontPaint = null }: { fontPaint?: FontPaint | null }) {
  return <script dangerouslySetInnerHTML={{ __html: buildInitScript(fontPaint) }} />;
}
