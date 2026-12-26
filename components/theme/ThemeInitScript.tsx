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
import { FONT_STACKS, FONT_STORAGE_KEY } from '../../lib/theme/fonts';
import {
  CHAT_RAIL_EXPANDIDA_KEY,
  CHAT_RAIL_RESERVA_CLASS,
  CHAT_RAIL_RESERVA_EXPANDIDA_CLASS,
  CHAT_RAIL_RESERVA_KEY,
} from '../../lib/chat/rail';

export function buildInitScript(): string {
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
var fk=localStorage.getItem('${FONT_STORAGE_KEY}');
if(typeof fk==='string'&&Object.prototype.hasOwnProperty.call(FS,fk)){r.style.setProperty('--font-sans',FS[fk]);r.setAttribute('data-font',fk);}
if(/^\\/(dashboard|process|profile)(\\/|$)/.test(location.pathname)&&localStorage.getItem('${CHAT_RAIL_RESERVA_KEY}')==='1'&&window.matchMedia('(min-width: 769px)').matches){r.classList.add('${CHAT_RAIL_RESERVA_CLASS}');if(localStorage.getItem('${CHAT_RAIL_EXPANDIDA_KEY}')==='1')r.classList.add('${CHAT_RAIL_RESERVA_EXPANDIDA_CLASS}');}
}
}catch(e){}
})();`;
}

/** Aplica el tema guardado antes de hidratar React */
export function ThemeInitScript() {
  return <script dangerouslySetInnerHTML={{ __html: buildInitScript() }} />;
}
