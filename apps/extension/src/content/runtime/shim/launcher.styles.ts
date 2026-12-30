export const launcherStyles = `
:host{

all:initial;

position:fixed;

inset:0;

z-index:2147483646;

pointer-events:none;

color-scheme:light dark;

font:13px/1.4 system-ui,sans-serif}


.surface{display:contents}

*{

box-sizing:border-box}

button{

font:inherit;

color:inherit;

cursor: var(--sniptale-action-cursor, pointer);

border:0;

background:transparent;

border-radius:6px}


.group,.menu,.error{
position:fixed;
background:var(--sniptale-launcher-panel);
pointer-events:auto}

.group{

display:flex;

gap:2px;

padding:4px;

border-radius:8px;

color:var(--sniptale-launcher-text);

border:1px solid var(--sniptale-launcher-border);

backdrop-filter:blur(12px);

box-shadow:0 8px 20px #0003}


[role=tooltip]{
position:absolute;
pointer-events:auto;
width:max-content;
max-width:min(280px,calc(100vw - 40px));
overflow-wrap:anywhere;
padding:8px 10px;
border-radius:6px;
background:var(--sniptale-launcher-text);
color:var(--sniptale-launcher-panel);
box-shadow:0 4px 14px #0003;
font:500 13px/18px system-ui,sans-serif;
cursor:default}
.group[data-top=true] [role=tooltip]{top:calc(100% + 6px)}
.group[data-top=false] [role=tooltip]{bottom:calc(100% + 6px)}
.group[data-left=true] [role=tooltip]{left:0}
.group[data-left=false] [role=tooltip]{right:0}

button.main{

width:32px;

height:32px;

display:grid;

place-items:center}

button.actions{
position:relative}

button.actions::before{
content:'';
position:absolute;
right:2px;
bottom:2px;
width:0;
height:0;
border-inline:2px solid transparent;
border-top:3px solid currentColor;
opacity:.42;
pointer-events:none}

button.actions[data-menu-side=up]::before{
top:2px;
bottom:auto;
transform:rotate(180deg)}

button:enabled:hover{
background:var(--sniptale-launcher-hover)}

button.actions[aria-expanded=true]{
background:var(--sniptale-launcher-selected);
color:var(--sniptale-launcher-accent)}

button.actions[aria-expanded=true]::before{
border-top-color:var(--sniptale-launcher-accent);
opacity:1}

button:focus-visible{

outline:2px solid var(--sniptale-launcher-focus);

outline-offset:1px}

button:disabled{

opacity:.5;

cursor:wait}

svg{

width:18px;

height:18px;

stroke:currentColor;

fill:none;

stroke-width:1.6;

stroke-linecap:round;

stroke-linejoin:round}


.grip{

position:absolute;

width:20px;

height:32px;

top:4px;

opacity:0;

pointer-events:none;

cursor:grab;

touch-action:none}

.group .grip{

display:grid;

place-items:center;

padding:0;

background:inherit;

color:inherit}

.group .grip svg{

width:16px;

height:16px;

stroke-width:2}

.group[data-left=true] .grip{

left:100%}

.group[data-left=false] .grip{

right:100%}

.group:hover .grip,.group:focus-within .grip,.group[data-dragging=true] .grip{

opacity:1;

pointer-events:auto}

.group[data-dragging=true] .grip{

cursor:grabbing}


.group[data-hover-only=true] .grip{
position:relative;
top:auto;
left:auto;
right:auto;
flex:0 0 20px;
margin-inline-end:2px;
opacity:1;
pointer-events:inherit;
background:transparent}

.group[data-hover-only=true] .grip::after{
content:'';
position:absolute;
inset-block:6px;
inset-inline-end:-2px;
width:1px;
background:currentColor;
opacity:.16;
pointer-events:none}


.group[data-hidden=true]{

opacity:0;

pointer-events:none}

.group[data-hidden=true] button{

pointer-events:none}


.menu{

width:280px;

max-width:calc(100vw - 16px);

max-height:calc(100vh - 96px);

overflow:auto;

overscroll-behavior:contain;

color:var(--sniptale-launcher-text);

box-shadow:0 4px 16px #0003;

border-radius:4px;

padding:5px}

.menu button{

display:flex;

align-items:center;

gap:6px;

min-height:32px;

margin-top:2px;

text-align:left;

width:100%;

padding:6px 8px;

white-space:normal;

overflow-wrap:anywhere}

.menu button:first-child{margin-top:0}

.menu button svg{width:18px;height:18px;flex-shrink:0;stroke-width:1.75}

.menu button span{min-width:0}

.menu button kbd{
margin-inline-start:auto;
flex-shrink:0;
font:inherit;
font-size:11px;
font-variant-numeric:tabular-nums;
min-width:18px;
text-align:center;
border-radius:4px;
border:1px solid var(--sniptale-launcher-border);
background:var(--sniptale-launcher-hover)
}

.error{

padding:8px 12px;

color:var(--sniptale-launcher-danger);

max-width:280px;

border-radius:8px;

box-shadow:0 4px 16px #0003}


.guide{
position:fixed;
inset:0;
pointer-events:none;
color:var(--sniptale-launcher-text)}

.guide-zone{
position:absolute;
width:64px;
height:64px;
border:1px dashed currentColor;
box-shadow:0 0 0 1px var(--sniptale-launcher-panel);
border-radius:12px;
opacity:.65;
background:color-mix(in srgb,currentColor 4%,transparent)}

.guide-zone[data-active=true]{
border:2px solid currentColor;
opacity:1;
background:color-mix(in srgb,currentColor 10%,transparent)}

.guide-zone[data-active=true]::after{
content:"";
position:absolute;
left:50%;
top:50%;
transform:translate(-50%,-50%);
width:28px;
height:8px;
border-radius:2px;
background:currentColor}

`;
