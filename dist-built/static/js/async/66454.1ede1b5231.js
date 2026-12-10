/*! LICENSE: 66454.1ede1b5231.js.LICENSE.txt */
"use strict";(self.rspackChunknewapi_web=self.rspackChunknewapi_web||[]).push([[66454],{37025(e,t,s){var a=s(72361),n=s(59453),i=s(50154),o=s(63243),r=s(14526),l=s(97415),c=s(75089),d=s(63162),p=s(37116),m=s(33834),u=s(67834),x=s(99893),h=s(68413),g=s(58522),k=s(72868),y=s(47303),b=s(56275);let f=(0,h.createContext)({code:"",language:"plaintext"}),v={csharp:"c#",golang:"go",js:"javascript",shell:"bash",shellscript:"bash",ts:"typescript"},A=/^[a-z0-9][a-z0-9+#._-]{0,31}$/i,w=l.Lz.theme({"&":{background:"transparent",color:"var(--foreground)",fontSize:"13px"},".cm-content":{caretColor:"var(--foreground)",fontFamily:"var(--font-mono)",lineHeight:"1.5rem",minHeight:"var(--code-editor-min-height)",minWidth:"max-content",padding:"1rem 1rem 1rem 0"},".cm-editor":{background:"transparent",width:"100%"},".cm-focused":{outline:"none"},".cm-gutters":{background:"transparent",borderRight:"0",color:"var(--muted-foreground)",fontFamily:"var(--font-mono)",fontSize:"13px",lineHeight:"1.5rem",padding:"0 1rem 0 0"},".cm-gutters:empty":{display:"none"},".cm-lineNumbers .cm-gutterElement":{minWidth:"2.5rem",padding:"0 1rem 0 0",textAlign:"right"},".cm-line":{padding:"0"},".cm-scroller":{fontFamily:"var(--font-mono)",lineHeight:"1.5rem",minHeight:"var(--code-editor-min-height)",overflow:"auto"},".cm-selectionBackground":{background:"color-mix(in oklch, var(--primary) 28%, transparent) !important"}}),j=(0,o.y9)(o.cr.define([{tag:c._A.heading,color:"#e06c75",fontWeight:"600"},{tag:[c._A.strong,c._A.emphasis],color:"#d19a66"},{tag:[c._A.link,c._A.url],color:"#61afef"},{tag:[c._A.monospace,c._A.contentSeparator],color:"#98c379"},{tag:[c._A.keyword,c._A.processingInstruction],color:"#c678dd"},{tag:[c._A.atom,c._A.bool,c._A.number],color:"#d19a66"},{tag:[c._A.string,c._A.inserted],color:"#98c379"},{tag:[c._A.deleted,c._A.invalid],color:"#e06c75"},{tag:[c._A.meta,c._A.comment],color:"var(--muted-foreground)"}]));function _(e){let t=e?.trim().toLowerCase()||"plaintext";return A.test(t)?v[t]??t:"plaintext"}function C(e){return`${1.5*Math.max(4,e)+2}rem`}function N(e){let{ariaLabel:t,autoFocus:s=!1,language:o,onChange:c,onKeyDown:d,placeholder:p,readOnly:m=!1,rows:u=8,showLineNumbers:x=!0,value:g}=e,k=(0,h.useRef)(null),y=(0,h.useRef)(null),b=(0,h.useRef)(g),f=(0,h.useRef)(c),v=(0,h.useRef)(d),A=`${1.5*Math.max(4,u)+2}rem`,C=(0,h.useMemo)(()=>{var e;let t,s;return s=["markdown"===(t=_((e={language:o,onKeyDown:e=>v.current?.(e),placeholder:p,readOnly:m,showLineNumbers:x}).language))||"md"===t||"mdx"===t?(0,i.wD)():"javascript"===t||"jsx"===t?(0,n.Q2)({jsx:"jsx"===t}):"typescript"===t||"tsx"===t?(0,n.Q2)({jsx:"tsx"===t,typescript:!0}):[],j,w,r.$t.tabSize.of(2),r.$t.readOnly.of(e.readOnly),l.Lz.editable.of(!e.readOnly),l.Lz.domEventHandlers({keydown:t=>(e.onKeyDown(t),t.defaultPrevented)})],e.placeholder&&s.push((0,l.qf)(e.placeholder)),e.showLineNumbers&&s.unshift((0,l.$K)()),s},[o,p,m,x]);return(0,h.useEffect)(()=>{f.current=c,v.current=d},[c,d]),(0,h.useEffect)(()=>{let e=k.current;if(!e)return;let t=new l.Lz({doc:b.current,extensions:[...C,l.Lz.updateListener.of(e=>{e.docChanged&&f.current?.(e.state.doc.toString())})],parent:e});return y.current=t,s&&t.focus(),()=>{t.destroy(),y.current=null}},[s,C]),(0,h.useEffect)(()=>{b.current=g;let e=y.current;e&&e.state.doc.toString()!==g&&e.dispatch({changes:{from:0,to:e.state.doc.length,insert:g}})},[g]),(0,a.jsx)("div",{"aria-label":t,"aria-readonly":m,className:"min-h-(--code-editor-min-height)",ref:k,role:"textbox",style:{"--code-editor-min-height":A}})}let I=e=>{let{bodyClassName:t,bodyMaxHeight:s,bodyOverlay:n,children:i,className:o,endActions:r,showToolbar:l=!1,title:c,...d}=e;return(0,a.jsxs)("div",{className:(0,b.cn)("group/code-block bg-muted/20 text-foreground my-3 w-full max-w-full overflow-hidden rounded-lg border shadow-xs",o),...d,children:[l&&(0,a.jsxs)("div",{className:"bg-muted/35 border-border/70 flex min-h-10 items-center gap-2 border-b px-2 py-1.5",children:[(0,a.jsx)("div",{className:"min-w-0 flex-1",children:(0,a.jsx)("div",{className:"text-muted-foreground truncate font-mono text-[11px] font-medium tracking-wide uppercase",children:c})}),r&&(0,a.jsx)("div",{className:"flex shrink-0 items-center gap-1",children:r})]}),(0,a.jsxs)("div",{className:"relative min-w-0",children:[(0,a.jsx)("div",{className:(0,b.cn)("code-block-scroll max-w-full overflow-auto transition-[max-height] duration-200 ease-out",t),style:{maxHeight:s},children:i}),n]})]})};s.d(t,{},{NG:e=>{let{code:t,collapsedLines:s=12,defaultCollapsed:n,enableCollapse:i=!0,filename:o,language:r,maxExpandedLines:l,maxCollapsedLines:c,showLineNumbers:u=!1,showToolbar:x=!1,title:b,className:v,children:A,...w}=e,{t:j}=(0,g.B)(),[O,S]=(0,h.useState)(!!n),T=_(r),L=(0,h.useMemo)(()=>t?t.split("\n").length:1,[t]),q=c??s,E=i&&L>q,P=E&&O,R=b??T,H=P?C(q):l?C(l):void 0;return(0,a.jsx)(f.Provider,{value:{code:t,language:T},children:(0,a.jsx)(I,{bodyClassName:"p-0",bodyMaxHeight:H,bodyOverlay:(0,a.jsxs)(a.Fragment,{children:[P&&(0,a.jsx)("div",{className:"from-muted/20 to-background pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-linear-to-b"}),!x&&A&&(0,a.jsx)("div",{className:"absolute top-2 right-2 flex items-center gap-1",children:A})]}),className:v,endActions:(0,a.jsxs)(a.Fragment,{children:[E&&(0,a.jsxs)(y.m_,{children:[(0,a.jsx)(y.k$,{render:(0,a.jsx)(k.$,{"aria-label":j(P?"Expand":"Collapse"),className:"size-8",onClick:()=>S(e=>!e),size:"icon-sm",type:"button",variant:"ghost",children:P?(0,a.jsx)(d.A,{className:"size-4"}):(0,a.jsx)(p.A,{className:"size-4"})})}),(0,a.jsx)(y.ZI,{children:(0,a.jsx)("p",{children:j(P?"Expand":"Collapse")})})]}),x&&A,(0,a.jsxs)(y.m_,{children:[(0,a.jsx)(y.k$,{render:(0,a.jsx)(k.$,{"aria-label":j("Download"),className:"size-8",onClick:()=>{if("u"<typeof window)return;let e=new Blob([t],{type:"text/plain;charset=utf-8"}),s=URL.createObjectURL(e),a=document.createElement("a");a.href=s,a.download=o||`code.${"plaintext"===T?"txt":T}`,a.click(),URL.revokeObjectURL(s)},size:"icon-sm",type:"button",variant:"ghost",children:(0,a.jsx)(m.A,{className:"size-4"})})}),(0,a.jsx)(y.ZI,{children:(0,a.jsx)("p",{children:j("Download")})})]})]}),showToolbar:x,title:R,...w,children:(0,a.jsx)(N,{ariaLabel:"string"==typeof R?R:T,language:r,readOnly:!0,rows:Math.min(Math.max(L,4),l??L),showLineNumbers:u,value:t})})})},gZ:e=>{let{onCopy:t,onError:s,timeout:n=2e3,children:i,className:o,...r}=e,{t:l}=(0,g.B)(),[c,d]=(0,h.useState)(!1),{code:p}=(0,h.useContext)(f),m=async()=>{if("u"<typeof window||!navigator?.clipboard?.writeText)return void s?.(Error("Clipboard API not available"));try{await navigator.clipboard.writeText(p),d(!0),t?.(),setTimeout(()=>d(!1),n)}catch(e){s?.(e)}},v=c?u.A:x.A,A=(0,a.jsx)(k.$,{"aria-label":l(c?"Copied!":"Copy code"),className:(0,b.cn)("size-8 shrink-0",o),onClick:m,size:"icon-sm",type:"button",variant:"ghost",...r,children:i??(0,a.jsx)(v,{size:14})});return(0,a.jsxs)(y.m_,{children:[(0,a.jsx)(y.k$,{render:A}),(0,a.jsx)(y.ZI,{children:(0,a.jsx)("p",{children:l(c?"Copied!":"Copy code")})})]})},oJ:e=>{let{actions:t,ariaLabel:s,autoFocus:n=!0,className:i,language:o,onChange:r,onKeyDown:l,placeholder:c,rows:d=8,title:p,value:m,...u}=e;return(0,a.jsx)(I,{bodyClassName:"p-0",className:i,endActions:t,showToolbar:!0,title:p,...u,children:(0,a.jsx)(N,{ariaLabel:s,autoFocus:n,language:o,onChange:r,onKeyDown:l,placeholder:c,rows:d,showLineNumbers:!0,value:m})})}})},57397(e,t,s){s.r(t),s.d(t,{component:()=>Y});var a=s(72361),n=s(34122),i=s(63170),o=s(13161),r=s(98721),l=s(55972),c=s(30669),d=s(98307),p=s(5623),m=s(38778),u=s(47296),x=s(63162),h=s(38766),g=s(68413),k=s(58522),y=s(18557),b=s(56782),f=s(39649),v=s(1738),A=s(13289),w=s(52048),j=s(56275),_=s(86094),C=s(40931),N=s(96855),I=s(52671);let O=(0,s(9781).A)("badge-check",[["path",{d:"M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z",key:"3c2336"}],["path",{d:"m9 12 2 2 4-4",key:"dzmm74"}]]);var S=s(37025),T=s(61868),L=s(43284),q=s(90879),E=s(49302),P=s(56920);function R(e){switch(e.kind){case"text":return`text:${e.text.slice(0,32)}`;case"list":return`list:${e.items[0]??""}`;case"code":return`code:${e.filename??e.language}:${e.code.slice(0,24)}`;case"callout":return`callout:${e.title}`;case"table":return`table:${e.columns.join("|")}:${e.rows[0]?.join("|")??""}`;case"params":return`params:${e.rows[0]?.name??""}`;case"steps":return`steps:${e.items[0]?.title??""}`;case"faq":return`faq:${e.items[0]?.question??""}`;case"tabs":return`tabs:${e.tabs.map(e=>e.id).join("|")}`;default:return"block"}}let H={info:{icon:_.A,wrapper:"border-sky-200/70 bg-sky-50/60 dark:border-sky-500/25 dark:bg-sky-500/10",iconClass:"text-sky-600 dark:text-sky-300"},tip:{icon:C.A,wrapper:"border-emerald-200/70 bg-emerald-50/60 dark:border-emerald-500/25 dark:bg-emerald-500/10",iconClass:"text-emerald-600 dark:text-emerald-300"},warn:{icon:N.A,wrapper:"border-amber-200/70 bg-amber-50/60 dark:border-amber-500/25 dark:bg-amber-500/10",iconClass:"text-amber-600 dark:text-amber-300"},danger:{icon:I.A,wrapper:"border-rose-200/70 bg-rose-50/60 dark:border-rose-500/25 dark:bg-rose-500/10",iconClass:"text-rose-600 dark:text-rose-300"}};function B(e){let t=H[e.tone],s=t.icon;return(0,a.jsxs)(L.Fc,{className:(0,j.cn)("items-start gap-x-2.5 border",t.wrapper),children:[(0,a.jsx)(s,{className:(0,j.cn)("mt-0.5 size-4",t.iconClass)}),(0,a.jsx)(L.XL,{className:"text-sm font-semibold",children:e.title}),e.text?(0,a.jsx)(L.TN,{className:"col-start-2 text-xs leading-relaxed",children:e.text}):null]})}function z(e){let{t}=(0,k.B)();return(0,a.jsxs)("div",{className:"space-y-2",children:[e.caption?(0,a.jsx)("p",{className:"text-muted-foreground text-xs font-medium",children:e.caption}):null,(0,a.jsx)("div",{className:"border-border/60 overflow-hidden rounded-lg border",children:(0,a.jsxs)(E.XI,{children:[(0,a.jsx)(E.A0,{children:(0,a.jsxs)(E.Hj,{className:"bg-muted/40 hover:bg-muted/40",children:[(0,a.jsx)(E.nd,{className:"w-[34%] text-xs",children:t("Parameter")}),(0,a.jsx)(E.nd,{className:"w-[16%] text-xs",children:t("Type")}),(0,a.jsx)(E.nd,{className:"text-xs",children:t("Description")})]})}),(0,a.jsx)(E.BF,{children:e.rows.map(e=>(0,a.jsxs)(E.Hj,{className:"align-top",children:[(0,a.jsx)(E.nA,{className:"py-2",children:(0,a.jsxs)("div",{className:"flex flex-wrap items-center gap-1.5",children:[(0,a.jsx)("code",{className:"bg-muted/70 rounded px-1.5 py-0.5 font-mono text-[11px] font-medium",children:e.name}),e.required?(0,a.jsx)(q.E,{variant:"outline",className:"border-rose-300/70 px-1 py-0 text-[10px] text-rose-600 dark:border-rose-500/40 dark:text-rose-300",children:t("Required")}):(0,a.jsx)(q.E,{variant:"outline",className:"text-muted-foreground px-1 py-0 text-[10px]",children:t("Optional")})]})}),(0,a.jsx)(E.nA,{className:"text-muted-foreground py-2 font-mono text-[11px]",children:e.type}),(0,a.jsx)(E.nA,{className:"text-muted-foreground py-2 text-xs leading-relaxed",children:e.description})]},e.name))})]})})]})}function M(e){return(0,a.jsxs)("div",{className:"space-y-2",children:[e.caption?(0,a.jsx)("p",{className:"text-muted-foreground text-xs font-medium",children:e.caption}):null,(0,a.jsx)("div",{className:"border-border/60 overflow-x-auto rounded-lg border",children:(0,a.jsxs)(E.XI,{children:[(0,a.jsx)(E.A0,{children:(0,a.jsx)(E.Hj,{className:"bg-muted/40 hover:bg-muted/40",children:e.columns.map(e=>(0,a.jsx)(E.nd,{className:"text-xs whitespace-nowrap",children:e},e))})}),(0,a.jsx)(E.BF,{children:e.rows.map(t=>(0,a.jsx)(E.Hj,{className:"align-top",children:e.columns.map((e,s)=>(0,a.jsx)(E.nA,{className:(0,j.cn)("py-2 text-xs leading-relaxed",0===s?"text-foreground font-medium":"text-muted-foreground"),children:t[s]??""},e))},t.join("|")))})]})})]})}function U(e){return(0,a.jsx)("ol",{className:"relative space-y-4 border-l border-dashed pl-6",children:e.items.map((e,t)=>(0,a.jsxs)("li",{className:"relative",children:[(0,a.jsx)("span",{className:"bg-primary/10 text-primary ring-background absolute -left-[1.72rem] flex size-6 items-center justify-center rounded-full text-[11px] font-semibold ring-4",children:t+1}),(0,a.jsx)("p",{className:"text-sm font-medium",children:e.title}),e.text?(0,a.jsx)("p",{className:"text-muted-foreground mt-1 text-xs leading-relaxed",children:e.text}):null,e.blocks?.length?(0,a.jsx)("div",{className:"mt-2 space-y-2",children:e.blocks.map(e=>(0,a.jsx)(K,{block:e},R(e)))}):null]},e.title))})}function K(e){let t=e.block;switch(t.kind){case"text":return(0,a.jsx)("p",{className:"text-muted-foreground text-sm leading-relaxed",children:t.text});case"list":return(0,a.jsx)("ul",{className:"space-y-1.5",children:t.items.map(e=>(0,a.jsxs)("li",{className:"flex gap-2 text-sm leading-relaxed",children:[(0,a.jsx)(O,{className:"text-primary/70 mt-0.5 size-3.5 shrink-0"}),(0,a.jsx)("span",{className:"text-muted-foreground",children:e})]},e))});case"code":return(0,a.jsx)(S.NG,{code:t.code,filename:t.filename,language:t.language,showLineNumbers:!0,showToolbar:!0,title:t.filename??t.language,children:(0,a.jsx)(S.gZ,{})});case"callout":return(0,a.jsx)(B,{tone:t.tone,title:t.title,text:t.text});case"table":return(0,a.jsx)(M,{caption:t.caption,columns:t.columns,rows:t.rows});case"params":return(0,a.jsx)(z,{caption:t.caption,rows:t.rows});case"steps":return(0,a.jsx)(U,{items:t.items});case"faq":return(0,a.jsx)(T.nD,{className:"border-border/60 rounded-lg border px-3",children:t.items.map((e,s)=>(0,a.jsxs)(T.As,{value:`faq-${s}`,className:s===t.items.length-1?"border-b-0":"",children:[(0,a.jsx)(T.$m,{className:"py-2.5 text-left text-sm font-medium hover:no-underline",children:e.question}),(0,a.jsx)(T.ub,{className:"text-muted-foreground pb-3 text-xs leading-relaxed",children:e.answer})]},e.question))});case"tabs":return(0,a.jsxs)(P.tU,{defaultValue:t.tabs[0]?.id,children:[(0,a.jsx)("div",{className:"border-border/60 -mx-1 overflow-x-auto px-1 pb-1",children:(0,a.jsx)(P.j7,{variant:"line",className:"gap-1",children:t.tabs.map(e=>(0,a.jsx)(P.Xi,{value:e.id,className:"px-2",children:e.label},e.id))})}),t.tabs.map(e=>(0,a.jsx)(P.av,{value:e.id,className:"pt-3",children:(0,a.jsxs)("div",{className:"space-y-3",children:[e.hint?(0,a.jsx)("p",{className:"text-muted-foreground text-xs",children:e.hint}):null,e.blocks.map(e=>(0,a.jsx)(K,{block:e},R(e)))]})},e.id))]});default:return null}}let D={title:"API Documentation",subtitle:"This site aggregates several model providers under one domain and exposes OpenAI, Anthropic and Gemini compatible protocols, plus built-in playground, image, speech and video capabilities. Use the official SDKs directly, or point coding tools such as Claude Code, Codex CLI, Cline and Cursor at this site. The guide is ordered the way you actually integrate: get it working, connect your tools, understand the parameters and errors, then billing and concurrency.",quickInfo:{baseUrlLabel:"Base URL",baseUrlHint:"Production",keyLabel:"API key",keyHint:"Console → API Keys",modelLabel:"Models",modelHint:"Model marketplace / GET v1/models"},sections:[{id:"quickstart",icon:"rocket",title:"Quick start",summary:"Five minutes to your first request: get a key, confirm group and model, call, verify.",blocks:[{kind:"callout",tone:"tip",title:"One key, three protocols",text:"OpenAI traffic goes to /v1/chat/completions, Anthropic traffic to /v1/messages and Gemini traffic to /v1beta/models/{model}:generateContent — same key, same domain."},{kind:"table",columns:["Environment","Base URL","Notes"],rows:[["Production","https://api.krisphyn.cc","Live traffic; use this domain"],["Test","https://test.krisphyn.cc","Integration testing; shares the production database, so avoid destructive changes"]]},{kind:"steps",items:[{title:"Create an API key",text:"Open Console → API Keys and create one. The key is shown only once, so store it immediately."},{title:"Pick one or more groups",text:'A key can be bound to a single group or to several. With one group the key is limited to that group. With several, requests fall back in the order you selected them — see "Groups and fallback order" below.'},{title:"Confirm models and prices",text:"The model marketplace lists live prices, context length and capability tags. GET /v1/models returns the models your key can actually call."},{title:"Send the first request",text:"Put the key in the Authorization header. Any of the snippets below works."}]},{kind:"tabs",tabs:[{id:"curl",label:"curl",blocks:[{kind:"code",language:"bash",filename:"first-request.sh",code:`curl https://api.krisphyn.cc/v1/chat/completions \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gpt-4o-mini",
    "messages": [
      {"role": "system", "content": "You are a concise assistant"},
      {"role": "user", "content": "Explain vector databases in one sentence"}
    ],
    "stream": false
  }'`},{kind:"text",text:"The response follows the OpenAI chat completion shape: choices[0].message.content holds the answer, usage reports token consumption and finish_reason explains why generation stopped (stop / length / tool_calls / content_filter)."}]},{id:"python",label:"Python",blocks:[{kind:"code",language:"python",filename:"first_request.py",code:`from openai import OpenAI

client = OpenAI(
    api_key="sk-xxxxxxxx",
    base_url="https://api.krisphyn.cc/v1",
)

resp = client.chat.completions.create(
    model="gpt-4o-mini",
    messages=[{"role": "user", "content": "Hello"}],
)

print(resp.choices[0].message.content)
print(resp.usage)`},{kind:"callout",tone:"info",title:"SDK versions",text:"openai SDK 1.x and 2.x both work; base_url must include /v1. Older 0.x releases should be upgraded because their parameter models differ a lot."}]},{id:"node",label:"Node.js",blocks:[{kind:"code",language:"javascript",filename:"first-request.mjs",code:`import OpenAI from 'openai'

const client = new OpenAI({
  apiKey: 'sk-xxxxxxxx',
  baseURL: 'https://api.krisphyn.cc/v1',
})

const resp = await client.chat.completions.create({
  model: 'gpt-4o-mini',
  messages: [{ role: 'user', content: 'Hello' }],
})

console.log(resp.choices[0].message.content)`},{kind:"code",language:"javascript",filename:"stream.mjs",code:`const stream = await client.chat.completions.create({
  model: 'gpt-4o-mini',
  messages: [{ role: 'user', content: 'Write a short poem about autumn' }],
  stream: true,
})

for await (const chunk of stream) {
  process.stdout.write(chunk.choices[0]?.delta?.content ?? '')
}`}]},{id:"anthropic",label:"Claude protocol",blocks:[{kind:"code",language:"bash",filename:"messages.sh",code:`curl https://api.krisphyn.cc/v1/messages \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "claude-sonnet-4-5",
    "max_tokens": 1024,
    "system": "You are a strict code reviewer",
    "messages": [{"role": "user", "content": "Review this SQL"}]
  }'`},{kind:"list",items:["system is a separate field; messages only accept user and assistant","max_tokens is required and rejected upstream when missing","Both auth styles work: Authorization: Bearer sk-xxx and x-api-key: sk-xxx","Streaming events are message_start / content_block_start / content_block_delta / message_delta / message_stop"]}]},{id:"gemini",label:"Gemini protocol",blocks:[{kind:"code",language:"bash",filename:"gemini.sh",code:`curl "https://api.krisphyn.cc/v1beta/models/gemini-2.5-pro:generateContent" \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{
    "contents": [
      {"role": "user", "parts": [{"text": "Introduce yourself"}]}
    ],
    "generationConfig": {"temperature": 0.5, "maxOutputTokens": 1024}
  }'`},{kind:"text",text:"The native Gemini protocol uses contents/parts and puts the model in the URL path. An OpenAI-compatible path is available at /v1beta/openai/models so the same code can switch protocols."}]}]},{kind:"callout",tone:"warn",title:"Mind the trailing /v1",text:"OpenAI compatible SDKs and tools expect the base URL to end with /v1, while Anthropic clients such as Claude Code expect it without /v1 because they append /v1/messages themselves."},{kind:"callout",tone:"danger",title:"Never commit keys",text:"Inject keys through environment variables or a secret manager. Files like .env, .cursor/rules or .continue/config.yaml are easy to commit by accident, which publishes the key."}]},{id:"tools",icon:"terminal",title:"Coding tools",summary:"Every mainstream assistant accepts a custom base URL and API key. Copy the configuration for the tool you use.",blocks:[{kind:"callout",tone:"info",title:"The three values",text:"Base URL, API key and model name. The model name must exist on this site (model marketplace or GET /v1/models); upstream vendor codes return 404."},{kind:"tabs",tabs:[{id:"claude-code",label:"Claude Code",hint:"Anthropic protocol, base URL without /v1",blocks:[{kind:"steps",items:[{title:"Export the environment variables",blocks:[{kind:"code",language:"bash",filename:"~/.zshrc",code:`export ANTHROPIC_BASE_URL="https://api.krisphyn.cc"
export ANTHROPIC_AUTH_TOKEN="sk-xxxxxxxx"
# Optional: pin the models (otherwise the tool defaults are used)
export ANTHROPIC_MODEL="claude-sonnet-4-5"
export ANTHROPIC_SMALL_FAST_MODEL="claude-haiku-4-5"`}]},{title:"Run it in your project",blocks:[{kind:"code",language:"bash",filename:"terminal",code:`cd your-project
claude`}]},{title:"Optionally use a settings file",text:'The same values work in the "env" block of ~/.claude/settings.json.',blocks:[{kind:"code",language:"json",filename:"~/.claude/settings.json",code:`{
  "env": {
    "ANTHROPIC_BASE_URL": "https://api.krisphyn.cc",
    "ANTHROPIC_AUTH_TOKEN": "sk-xxxxxxxx"
  }
}`}]}]},{kind:"callout",tone:"tip",title:'"Model not found"',text:"Claude Code's built-in model names may not exist here. Point ANTHROPIC_MODEL (and ANTHROPIC_SMALL_FAST_MODEL) at the exact names from the marketplace."},{kind:"callout",tone:"warn",title:"Do not add /v1",text:"Claude Code appends /v1/messages itself. Using https://api.krisphyn.cc/v1 produces /v1/v1/messages and a 404."}]},{id:"codex",label:"OpenAI Codex CLI",hint:"OpenAI protocol, wire_api = responses recommended",blocks:[{kind:"code",language:"toml",filename:"~/.codex/config.toml",code:`model = "gpt-5"
model_provider = "krisphyn"

[model_providers.krisphyn]
name = "Krisphyn"
base_url = "https://api.krisphyn.cc/v1"
env_key = "KRISPHYN_API_KEY"
wire_api = "responses"   # use "chat" when the model only supports chat`},{kind:"code",language:"bash",filename:"terminal",code:`export KRISPHYN_API_KEY="sk-xxxxxxxx"
codex "refactor this function"`},{kind:"list",items:["wire_api selects the protocol: responses hits /v1/responses, chat hits /v1/chat/completions","Both protocols are available here; pick the one the model supports","Codex also calls /v1/responses/compact and /v1/alpha/search and degrades gracefully"]}]},{id:"cline",label:"Cline / Roo / Kilo",hint:"VS Code extensions, use OpenAI Compatible",blocks:[{kind:"list",items:['Open the extension settings and choose the "OpenAI Compatible" provider',"Base URL: https://api.krisphyn.cc/v1","API key: sk-xxxxxxxx","Model ID: an existing model name, e.g. gpt-4o-mini, claude-sonnet-4-5, deepseek-chat","Enable image support and set the context length if you need them","Add several models to switch between them in chat"]},{kind:"callout",tone:"warn",title:"Model IDs are not validated locally",text:"A wrong name only fails at request time with 404. Copy the name from the marketplace."}]},{id:"cursor",label:"Cursor",blocks:[{kind:"steps",items:[{title:"Open settings",text:"Cursor Settings → Models → OpenAI API Key."},{title:"Fill key and base URL",text:'Enter the key, tick "Override OpenAI Base URL" and use https://api.krisphyn.cc/v1.'},{title:"Add the model",text:"Add a custom model with the exact site name and enable it; Cursor rejects unknown model names."},{title:"Optionally use the Anthropic protocol",text:"For Claude models use https://api.krisphyn.cc (no /v1) with the same key."}]}]},{id:"continue",label:"Continue",blocks:[{kind:"code",language:"yaml",filename:"~/.continue/config.yaml",code:`name: krisphyn
version: 1.0.0
schema: v1
models:
  - name: GPT 4o mini
    provider: openai
    model: gpt-4o-mini
    apiBase: https://api.krisphyn.cc/v1
    apiKey: sk-xxxxxxxx
    roles: [chat, edit, apply]

  - name: Embedding
    provider: openai
    model: text-embedding-3-small
    apiBase: https://api.krisphyn.cc/v1
    apiKey: sk-xxxxxxxx
    roles: [embed]`},{kind:"text",text:"roles decides what the model is used for (chat, edit, autocomplete, embeddings). Wrong roles silently do nothing and waste quota."}]},{id:"aider",label:"Aider",blocks:[{kind:"code",language:"bash",filename:"terminal",code:`export OPENAI_API_BASE="https://api.krisphyn.cc/v1"
export OPENAI_API_KEY="sk-xxxxxxxx"

aider --model openai/gpt-4o-mini`},{kind:"callout",tone:"info",title:"Provider prefix",text:"Aider expects a provider prefix such as openai/xxx. For the Anthropic protocol use anthropic/claude-sonnet-4-5 together with ANTHROPIC_BASE_URL."}]},{id:"zed",label:"Zed",blocks:[{kind:"code",language:"json",filename:"~/.config/zed/settings.json",code:`{
  "language_models": {
    "openai": {
      "api_url": "https://api.krisphyn.cc/v1",
      "available_models": [
        { "name": "gpt-4o-mini", "max_tokens": 128000 }
      ]
    }
  }
}`}]},{id:"opencode",label:"OpenCode / terminal agents",blocks:[{kind:"code",language:"json",filename:"opencode.json",code:`{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "krisphyn": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Krisphyn",
      "options": {
        "baseURL": "https://api.krisphyn.cc/v1",
        "apiKey": "sk-xxxxxxxx"
      },
      "models": {
        "gpt-4o-mini": { "name": "GPT 4o mini" }
      }
    }
  }
}`},{kind:"text",text:"Any OpenAI-compatible agent that allows a custom baseURL follows the same recipe: point it here, pass the key, list the model names."}]},{id:"desktop",label:"Desktop clients",hint:"Cherry Studio / NextChat / Chatbox / LobeChat",blocks:[{kind:"table",columns:["Client","Where","Base URL"],rows:[["Cherry Studio","Settings → Model providers → Add (OpenAI compatible)","https://api.krisphyn.cc/v1"],["NextChat","Settings → Custom endpoint","https://api.krisphyn.cc"],["Chatbox","Settings → Models → OpenAI API compatible","https://api.krisphyn.cc/v1"],["LobeChat","Providers → OpenAI → Proxy URL","https://api.krisphyn.cc/v1"]]},{kind:"list",items:["The API key is always sk-xxxxxxxx","Models usually need to be added manually: built-in lists contain upstream names that may not exist here","Most clients append /v1/chat/completions themselves, so the base URL should stop at /v1"]}]},{id:"server",label:"Self-hosted",hint:"Open WebUI / Dify / LangChain / LlamaIndex",blocks:[{kind:"code",language:"bash",filename:"open-webui",code:`docker run -d -p 3000:8080 \\
  -e OPENAI_API_BASE_URL="https://api.krisphyn.cc/v1" \\
  -e OPENAI_API_KEY="sk-xxxxxxxx" \\
  -v open-webui:/app/backend/data \\
  --name open-webui \\
  ghcr.io/open-webui/open-webui:main`},{kind:"code",language:"python",filename:"langchain_example.py",code:`from langchain_openai import ChatOpenAI

llm = ChatOpenAI(
    model="gpt-4o-mini",
    api_key="sk-xxxxxxxx",
    base_url="https://api.krisphyn.cc/v1",
    temperature=0.3,
    max_output_tokens=2048,
)

print(llm.invoke("Introduce yourself in one sentence").content)`},{kind:"list",items:["Dify: Settings → Model provider → OpenAI-API-compatible, base URL https://api.krisphyn.cc/v1","Server-side integrations should use keys, not accounts: keys can be limited, revoked and audited individually","Set stream to true for streaming responses","Keep batch jobs serial or low-concurrency: the site shares one concurrency pool"]}]},{id:"routing",label:"Groups and fallback order",hint:"A key can be bound to several groups",blocks:[{kind:"text",text:"When creating or editing a key, the group field accepts multiple selections and the selection order is the fallback order. Groups are tried in order: when the current group has no available channel for the model, the next one is used automatically. Billing uses the group that succeeded."},{kind:"list",items:["One group = classic behaviour: only that group’s models and multiplier apply",'Several groups = ordered fallback: useful for "cheap primary, premium backup" setups',"The key list renders the order as groupA → groupB; hover for details","Multi-group keys enable cross-group retry: retries inside a group are exhausted before moving on","The model list of a multi-group key is the union of the selected groups"]},{kind:"callout",tone:"tip",title:"Recommended setup",text:"Put the stable but expensive group first and the cheap but flaky one after it: you keep costs down without a single group outage breaking everything."}]}]}]},{id:"params",icon:"sliders",title:"Parameters",summary:"Common parameters per endpoint. Unlisted fields are forwarded to the upstream protocol unchanged.",blocks:[{kind:"callout",tone:"info",title:"The upstream protocol decides",text:"This site is a gateway: parameters are forwarded as-is. Whether a parameter has an effect depends on the model itself — a reasoning model may ignore temperature."},{kind:"tabs",tabs:[{id:"chat",label:"Chat /v1/chat/completions",blocks:[{kind:"params",caption:"Request body",rows:[{name:"model",type:"string",required:!0,description:"Model name as shown on this site."},{name:"messages",type:"array",required:!0,description:"Roles: system / user / assistant / tool / developer. content may be a string or an array of parts."},{name:"stream",type:"boolean",description:"SSE streaming: each line starts with data:, the stream ends with data: [DONE]. Interrupted streams are not rolled back."},{name:"stream_options",type:"object",description:'{ "include_usage": true } appends a usage message at the end of the stream.'},{name:"temperature",type:"number",description:"0–2. Use 0–0.3 for code, extraction and structured output; 0.8+ for creative writing."},{name:"top_p",type:"number",description:"Nucleus sampling, 0–1. Usually tune one of temperature / top_p."},{name:"max_tokens",type:"integer",description:"Output cap (some newer models use max_completion_tokens). Reasoning tokens may count toward it."},{name:"presence_penalty",type:"number",description:"Topic repetition penalty, -2–2."},{name:"frequency_penalty",type:"number",description:"Token frequency penalty, -2–2."},{name:"stop",type:"string | string[]",description:"Stop sequences, up to four."},{name:"n",type:"integer",description:"Number of candidates. Values above 1 are billed accordingly."},{name:"seed",type:"integer",description:"Random seed; usually reproduces results but not guaranteed by every upstream."},{name:"tools",type:"array",description:"Function calling definitions following the OpenAI JSON Schema."},{name:"tool_choice",type:"string | object",description:"auto / none / required, or a specific function."},{name:"parallel_tool_calls",type:"boolean",description:"Allow multiple tool calls per turn; useful for agent loops."},{name:"response_format",type:"object",description:'{ "type": "json_object" } for JSON output; json_schema for strict schemas.'},{name:"reasoning_effort",type:"string",description:'low / medium / high for reasoning models; matches the "reasoning effort" control in the playground.'},{name:"user",type:"string",description:"End-user identifier for upstream safety and analytics."}]},{kind:"code",language:"json",filename:"chat-request.json",code:`{
  "model": "gpt-4o-mini",
  "messages": [{"role": "user", "content": "Group these log lines by level"}],
  "stream": true,
  "temperature": 0.2,
  "max_tokens": 1024,
  "stream_options": {"include_usage": true}
}`},{kind:"code",language:"python",filename:"tool_call.py",code:`from openai import OpenAI

client = OpenAI(api_key="sk-xxxxxxxx", base_url="https://api.krisphyn.cc/v1")

tools = [{
    "type": "function",
    "function": {
        "name": "get_weather",
        "description": "Look up the weather for a city",
        "parameters": {
            "type": "object",
            "properties": {"city": {"type": "string"}},
            "required": ["city"],
        },
    },
}]

resp = client.chat.completions.create(
    model="gpt-4o-mini",
    messages=[{"role": "user", "content": "What is the weather in Beijing?"}],
    tools=tools,
)

if resp.choices[0].message.tool_calls:
    call = resp.choices[0].message.tool_calls[0]
    print(call.function.name, call.function.arguments)`}]},{id:"multimodal",label:"Image input",blocks:[{kind:"text",text:"Pass content as an array; images use the image_url structure with a public URL or a data:base64 payload."},{kind:"code",language:"json",filename:"vision-request.json",code:`{
  "model": "gpt-4o-mini",
  "messages": [
    {
      "role": "user",
      "content": [
        {"type": "text", "text": "What is wrong in this screenshot?"},
        {"type": "image_url", "image_url": {"url": "https://example.com/a.png"}}
      ]
    }
  ]
}`},{kind:"callout",tone:"warn",title:"Vision costs",text:"Not every model accepts images, and images are billed as vision tokens. Downscale large screenshots to about 1024px first."}]},{id:"anthropic",label:"Claude /v1/messages",blocks:[{kind:"params",caption:"Differences from the OpenAI shape",rows:[{name:"model",type:"string",required:!0,description:"e.g. claude-sonnet-4-5."},{name:"max_tokens",type:"integer",required:!0,description:"Required, unlike the OpenAI protocol."},{name:"system",type:"string",description:"System prompt is a separate field; messages only accept user and assistant."},{name:"messages[].content",type:"string | array",description:'A string, or [{type:"text"},{type:"image",source:{...}}].'},{name:"tools",type:"array",description:"Shape: {name, description, input_schema}."},{name:"tool_choice",type:"object",description:'{ "type": "auto" | "any" | "tool", "name": ... }.'},{name:"stream",type:"boolean",description:"SSE events: message_start → content_block_start → content_block_delta → message_delta → message_stop."},{name:"thinking",type:"object",description:"Extended thinking; adds thinking blocks and extra token consumption."}]},{kind:"code",language:"bash",filename:"messages.sh",code:`curl https://api.krisphyn.cc/v1/messages \\
  -H "x-api-key: sk-xxxxxxxx" \\
  -H "anthropic-version: 2023-06-01" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "claude-sonnet-4-5",
    "max_tokens": 2048,
    "system": "You are a strict code reviewer",
    "messages": [{"role": "user", "content": "Review this SQL"}]
  }'`},{kind:"callout",tone:"info",title:"Both auth headers work",text:"Authorization: Bearer sk-xxx and the Anthropic style x-api-key: sk-xxx are both accepted."}]},{id:"embedding",label:"Embeddings /v1/embeddings",blocks:[{kind:"params",rows:[{name:"model",type:"string",required:!0,description:"e.g. text-embedding-3-small."},{name:"input",type:"string | string[]",required:!0,description:"Keep batches under ~96 items."},{name:"encoding_format",type:"string",description:"float (default) or base64."},{name:"dimensions",type:"integer",description:"Output size where supported."},{name:"user",type:"string",description:"End-user identifier."}]},{kind:"code",language:"python",filename:"embedding.py",code:`from openai import OpenAI

client = OpenAI(api_key="sk-xxxxxxxx", base_url="https://api.krisphyn.cc/v1")

resp = client.embeddings.create(
    model="text-embedding-3-small",
    input=["first chunk", "second chunk"],
)

for item in resp.data:
    print(item.index, len(item.embedding))`}]},{id:"image",label:"Images /v1/images/generations",blocks:[{kind:"params",rows:[{name:"model",type:"string",required:!0,description:"Must be available in an image-tagged group."},{name:"prompt",type:"string",required:!0,description:"Subject, style, composition, lighting and lens."},{name:"n",type:"integer",description:"Number of images, billed per image."},{name:"size",type:"string",description:"e.g. 1024x1024, 1792x1024 — model dependent."},{name:"quality",type:"string",description:"standard / hd where supported."},{name:"response_format",type:"string",description:"url (default) or b64_json."},{name:"user",type:"string",description:"End-user identifier."}]},{kind:"code",language:"bash",filename:"image.sh",code:`curl https://api.krisphyn.cc/v1/images/generations \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gpt-image-1",
    "prompt": "cyberpunk Tokyo street on a rainy night, neon reflections, cinematic",
    "n": 1,
    "size": "1024x1024"
  }'`},{kind:"callout",tone:"warn",title:"Image groups only",text:'The key group must be tagged as an image group, otherwise the request returns 503 "no available channel".'}]},{id:"audio",label:"Audio /v1/audio/*",blocks:[{kind:"params",caption:"POST /v1/audio/speech",rows:[{name:"model",type:"string",required:!0,description:"Speech model name."},{name:"input",type:"string",required:!0,description:"Text to synthesize."},{name:"voice",type:"string",required:!0,description:"Voice id, listable via GET /v1/voices."},{name:"response_format",type:"string",description:"mp3 / opus / aac / flac / wav / pcm."},{name:"speed",type:"number",description:"0.25–4.0."}]},{kind:"code",language:"bash",filename:"speech.sh",code:`curl https://api.krisphyn.cc/v1/audio/speech \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"tts-1","input":"Hello world","voice":"alloy","response_format":"mp3"}' \\
  --output hello.mp3`},{kind:"code",language:"bash",filename:"transcription.sh",code:`# transcription and translation use multipart/form-data
curl https://api.krisphyn.cc/v1/audio/transcriptions \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -F "file=@meeting.mp3" \\
  -F "model=whisper-1" \\
  -F "language=zh" \\
  -F "response_format=json"`},{kind:"list",items:["Transcription response formats: json / text / srt / vtt","Keep audio under ~25MB and split long files; long audio may time out","Audio models must be available in an audio-tagged group"]}]},{id:"video",label:"Video tasks /v1/videos",blocks:[{kind:"text",text:"Video generation is asynchronous: submit, then poll. The exact fields are defined by the backend task plugin; the task log shows what was actually submitted and billed."},{kind:"code",language:"bash",filename:"video-task.sh",code:`# submit
curl https://api.krisphyn.cc/v1/videos \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"sora-2","prompt":"an orange cat stretching on a windowsill","duration":5}'

# poll: queued / in_progress / completed / failed
curl https://api.krisphyn.cc/v1/videos/<task_id> \\
  -H "Authorization: Bearer sk-xxxxxxxx"`},{kind:"code",language:"python",filename:"video_poll.py",code:`import time
import requests

BASE = "https://api.krisphyn.cc"
HEADERS = {"Authorization": "Bearer sk-xxxxxxxx"}

task = requests.post(
    f"{BASE}/v1/videos",
    headers={**HEADERS, "Content-Type": "application/json"},
    json={"model": "sora-2", "prompt": "an orange cat stretching", "duration": 5},
).json()

task_id = task.get("id") or task.get("task_id")
delay = 5
while True:
    state = requests.get(f"{BASE}/v1/videos/{task_id}", headers=HEADERS).json()
    if state.get("status") in ("completed", "failed"):
        print(state.get("status"), state.get("url") or state.get("error"))
        break
    time.sleep(delay)
    delay = min(delay * 1.5, 30)`},{kind:"callout",tone:"info",title:"Polling advice",text:"Start at 5s and back off to 15–30s. Failed tasks are refunded; resubmitting bills twice."}]},{id:"tts-native",label:"Native TTS",blocks:[{kind:"text",text:"Besides the OpenAI compatible /v1/audio/speech, the native asynchronous speech protocol is available for long text, batches and custom voices."},{kind:"table",columns:["Endpoint","Method","Purpose"],rows:[["/v1/tts","POST","Submit a synthesis task"],["/v1/tts/stream","POST","Streaming synthesis"],["/v1/speech/results?uuid=...","GET","Poll your own task"],["/v1/voices","GET","List voices"]]},{kind:"code",language:"json",filename:"tts-native.json",code:`{
  "model": "doubao-tts",
  "text": "Long text to synthesize",
  "voice": "zh_female_qingxin",
  "format": "mp3",
  "speed": 1.0,
  "stream": false
}`},{kind:"callout",tone:"tip",title:"When to use which",text:"Short sentence and mp3 → /v1/audio/speech. Long text, batches, many voices → /v1/tts plus polling."}]}]}]},{id:"errors",icon:"bug",title:"Errors",summary:"Read the status code and message, then check channels and groups. Every request has a request id in the logs.",blocks:[{kind:"table",columns:["Status","Typical message","Cause","Fix"],rows:[["400","invalid request body","Missing field, wrong type, or unsupported parameter","Check the JSON against the parameter tables"],["401","invalid access token","Missing or invalid key","Send Authorization: Bearer sk-xxx"],["403","group not allowed / quota insufficient","The key group cannot use the model, or quota is exhausted","Use a key from the right group, or top up"],["403","identity declaration required","The group requires the overseas-user declaration","Complete the declaration on the profile page"],["404","model not found","Wrong model name, or not in this group","Copy the exact name from GET /v1/models"],["413","request entity too large","Long context or a large base64 image","Trim the context or downscale images"],["429","queue timeout / rate limited","The shared concurrency pool is full","Retry with exponential backoff"],["500","relay error / upstream error","Upstream failure or rejected parameters","Capture the request id and retry"],["502","bad gateway","The connection to the upstream was reset","Retry later; frequent errors mean an unstable upstream"],["503","no available channel","No channel for this model in this group","Retry, or use another group/model; multi-group keys fall back automatically"]]},{kind:"callout",tone:"tip",title:"Triage order",text:"① Read the status code and message → ② look up the request id in the usage log to see the channel, group and token usage → ③ decide whether it is a request-side or channel-side problem → ④ fix parameters or switch groups."},{kind:"list",items:['"No available channel" is not a key problem: the group simply has no usable channel for that model','"Upstream error" means the request reached the channel and the upstream rejected it or failed','"Quota insufficient" means balance and subscription quota are both exhausted','"Group not allowed" means the model is not available in the groups bound to the key',"Interrupted streams are not rolled back and are billed for the tokens already produced","If one group returns intermittent 503 while others work, bind an extra group as a fallback"]},{kind:"code",language:"python",filename:"retry_with_backoff.py",code:`import random
import time

from openai import APIStatusError, OpenAI

client = OpenAI(api_key="sk-xxxxxxxx", base_url="https://api.krisphyn.cc/v1")

RETRYABLE = (429, 500, 502, 503)


def chat(messages, retries=4):
    for attempt in range(retries):
        try:
            return client.chat.completions.create(
                model="gpt-4o-mini",
                messages=messages,
            )
        except APIStatusError as exc:
            if exc.status_code in RETRYABLE and attempt < retries - 1:
                delay = min(2 ** attempt + random.random(), 30)
                time.sleep(delay)
                continue
            raise`},{kind:"code",language:"javascript",filename:"retry.mjs",code:`import OpenAI from 'openai'

const client = new OpenAI({
  apiKey: 'sk-xxxxxxxx',
  baseURL: 'https://api.krisphyn.cc/v1',
})

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function chat(messages, retries = 4) {
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      return await client.chat.completions.create({ model: 'gpt-4o-mini', messages })
    } catch (err) {
      const retryable = [429, 500, 502, 503].includes(err?.status)
      if (!retryable || attempt === retries - 1) throw err
      await sleep(Math.min(2 ** attempt * 1000 + Math.random() * 500, 30000))
    }
  }
}`},{kind:"callout",tone:"danger",title:"Never retry without delay",text:"Immediate retries after 429 keep the pool saturated and cause an avalanche. Always back off exponentially, cap the retries, and avoid firing many parallel requests."},{kind:"code",language:"bash",filename:"debug-curl.sh",code:`# shortest debugging path: status, body and request id
curl -sS -D - https://api.krisphyn.cc/v1/chat/completions \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"gpt-4o-mini","messages":[{"role":"user","content":"hi"}]}' \\
  | tee /tmp/resp.txt`}]},{id:"billing",icon:"wallet",title:"Billing",summary:"Subscription quota is consumed before the wallet balance, and each modality is billed differently.",blocks:[{kind:"table",columns:["Modality","Billing","Notes"],rows:[["Text","Per token","Input, output, cache read and cache write priced separately"],["Images","Per image","Price depends on size and quality"],["Speech synthesis","Per character / call","Defined by the channel"],["Speech recognition","Per second","Billed by audio duration"],["Video tasks","Per second / call","Defined by the task plugin; failures refunded"]]},{kind:"list",items:["Balance, subscription quota and usage details live in Wallet, Subscriptions & Payment and Usage Logs","Cache hits cost far less than regular input — reuse identical prefixes for long contexts","Subscription quota is consumed before the wallet balance","The final price is model multiplier × group multiplier, so switching groups changes the bill","Failed requests are usually free; streams are billed for produced tokens"]},{kind:"callout",tone:"info",title:'Why a log row shows "-"',text:"Failed requests, refunds and unsettled task usage show no cost until settlement completes."}]},{id:"limits",icon:"gauge",title:"Concurrency, fallback and priority pass",summary:"One shared concurrency pool, ordered fallback for multi-group keys, and a priority pass that only changes queue order.",blocks:[{kind:"text",text:"The whole site shares one concurrency pool, with optional per-group limits. When the pool is full, requests wait in a queue and 429 is returned once the wait exceeds the limit."},{kind:"list",items:["Multi-group keys fall back in the selected order: no channel in the current group switches to the next","Multi-group keys enable cross-group retry: retries inside a group are exhausted first","A priority pass grants no quota and changes no pricing; it only wins a slot earlier when the pool is full","Eligibility is evaluated per request and only while the pass is valid","Usage logs mark every request made while holding a pass with a gold badge","Back off exponentially on 429 instead of firing many requests at once"]},{kind:"callout",tone:"info",title:"Checking your own pass",text:'Open Subscriptions & Payment; pass plans are listed with a gold "Priority pass" badge.'}]}]},G={title:"API 接入文档",subtitle:"本站在同一个域名下聚合了多家大模型服务，对外提供 OpenAI、Anthropic、Gemini 兼容协议，并内置游乐场、图像生成、语音与视频能力。你既可以用官方 SDK 直接调用，也可以把 Claude Code、Codex CLI、Cline、Cursor 这类编码工具直接接进来。本文按「先跑通 → 再接入工具 → 再看懂参数与报错 → 最后是计费与并发」的顺序展开。",quickInfo:{baseUrlLabel:"接入地址 Base URL",baseUrlHint:"生产环境",keyLabel:"API 密钥",keyHint:"控制台 → API 密钥",modelLabel:"可用模型",modelHint:"模型广场 / GET v1/models"},sections:[{id:"quickstart",icon:"rocket",title:"快速开始",summary:"五分钟跑通第一个请求：拿密钥、确认分组与模型、发起调用、验证返回。",blocks:[{kind:"callout",tone:"tip",title:"一套密钥同时支持三种主流协议",text:"OpenAI 协议走 /v1/chat/completions，Anthropic 协议走 /v1/messages，Gemini 协议走 /v1beta/models/{model}:generateContent。同一个密钥、同一个域名，不需要为不同协议分别申请账号。"},{kind:"table",columns:["环境","Base URL","说明"],rows:[["生产","https://api.krisphyn.cc","正式调用与线上业务，推荐接入这个域名"],["测试","https://test.krisphyn.cc","联调验证用；与生产共用同一份数据库，请勿执行破坏性操作"]]},{kind:"steps",items:[{title:"创建 API 密钥",text:"登录后进入「控制台 → API 密钥」点击新建。密钥形如 sk-xxxxxxxx，只在创建时完整显示一次，请立刻保存；丢失后只能删除重建。"},{title:"确认分组（可多选）",text:"密钥可以绑定一个或多个分组。单个分组时该密钥只能调用该分组的模型；选择多个分组时，请求会按选择顺序尝试，前一个分组没有可用渠道就自动切到下一个，下文的「分组与回退顺序」会详细说明。"},{title:"确认模型与价格",text:"在「模型广场」查看实时价格、上下文长度与能力标签；或调用 GET /v1/models 拿到当前密钥真正可用的模型清单。模型名必须与站内完全一致。"},{title:"发起第一个请求",text:"把密钥放进 Authorization 头即可。下面三种写法任选其一，成功即返回 JSON。"}]},{kind:"tabs",tabs:[{id:"curl",label:"curl",blocks:[{kind:"code",language:"bash",filename:"first-request.sh",code:`curl https://api.krisphyn.cc/v1/chat/completions \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gpt-4o-mini",
    "messages": [
      {"role": "system", "content": "你是一个简洁、务实的助手"},
      {"role": "user", "content": "用一句话解释什么是向量数据库"}
    ],
    "stream": false
  }'`},{kind:"text",text:"返回体是标准 OpenAI chat completion 结构：choices[0].message.content 是模型输出，usage 里是 token 用量，finish_reason 说明结束原因（stop / length / tool_calls / content_filter）。"}]},{id:"python",label:"Python",blocks:[{kind:"code",language:"python",filename:"first_request.py",code:`from openai import OpenAI

client = OpenAI(
    api_key="sk-xxxxxxxx",
    base_url="https://api.krisphyn.cc/v1",
)

resp = client.chat.completions.create(
    model="gpt-4o-mini",
    messages=[{"role": "user", "content": "你好"}],
)

print(resp.choices[0].message.content)
print(resp.usage)`},{kind:"callout",tone:"info",title:"SDK 版本",text:"官方 openai SDK 1.x 与 2.x 都可用；base_url 必须带 /v1。老版本 SDK（0.x）请升级，因为 0.x 的参数模型与新版差异较大。"}]},{id:"node",label:"Node.js",blocks:[{kind:"code",language:"javascript",filename:"first-request.mjs",code:`import OpenAI from 'openai'

const client = new OpenAI({
  apiKey: 'sk-xxxxxxxx',
  baseURL: 'https://api.krisphyn.cc/v1',
})

const resp = await client.chat.completions.create({
  model: 'gpt-4o-mini',
  messages: [{ role: 'user', content: '你好' }],
})

console.log(resp.choices[0].message.content)`},{kind:"code",language:"javascript",filename:"stream.mjs",code:`const stream = await client.chat.completions.create({
  model: 'gpt-4o-mini',
  messages: [{ role: 'user', content: '写一首关于秋天的短诗' }],
  stream: true,
})

for await (const chunk of stream) {
  process.stdout.write(chunk.choices[0]?.delta?.content ?? '')
}`}]},{id:"anthropic",label:"Claude 协议",blocks:[{kind:"code",language:"bash",filename:"messages.sh",code:`curl https://api.krisphyn.cc/v1/messages \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "claude-sonnet-4-5",
    "max_tokens": 1024,
    "system": "你是一个严谨的代码审查助手",
    "messages": [{"role": "user", "content": "帮我看看这段 SQL 有没有问题"}]
  }'`},{kind:"list",items:["system 是独立字段，不放进 messages；messages 只接受 user 与 assistant","max_tokens 是必填项，不填会被上游直接拒绝","鉴权头两种都收：Authorization: Bearer sk-xxx 或 Anthropic 官方的 x-api-key: sk-xxx","流式返回的 SSE 事件类型是 message_start / content_block_delta / message_delta / message_stop"]}]},{id:"gemini",label:"Gemini 协议",blocks:[{kind:"code",language:"bash",filename:"gemini.sh",code:`curl "https://api.krisphyn.cc/v1beta/models/gemini-2.5-pro:generateContent" \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{
    "contents": [
      {"role": "user", "parts": [{"text": "介绍一下你自己"}]}
    ],
    "generationConfig": {"temperature": 0.5, "maxOutputTokens": 1024}
  }'`},{kind:"text",text:"Gemini 原生协议使用 contents/parts 结构，模型名写在 URL 路径里。站内同时提供 /v1beta/openai/models 兼容路径，方便同一套代码切换。"}]}]},{kind:"callout",tone:"warn",title:"Base URL 结尾的 /v1 很容易填错",text:"OpenAI 兼容的 SDK 与工具一般要求 Base URL 带 /v1（https://api.krisphyn.cc/v1）；而 Anthropic 协议的客户端（如 Claude Code）要求不带 /v1，只填 https://api.krisphyn.cc，因为客户端会自己拼 /v1/messages。"},{kind:"callout",tone:"danger",title:"密钥不要提交进代码仓库",text:"请使用环境变量或密钥管理工具注入。仓库里的 .env、.cursor/rules、.continue/config.yaml 这类文件很容易被误提交，等于把密钥公开。"}]},{id:"tools",icon:"terminal",title:"接入到编码工具",summary:"主流编码助手都支持自定义 Base URL 与 API Key。下面按工具给出可直接复制的配置。",blocks:[{kind:"callout",tone:"info",title:"通用三件套",text:"无论哪个工具，都需要三个值：Base URL、API Key、模型名称。模型名必须是站内真实存在的模型（在模型广场或 GET /v1/models 里能看到），填上游厂商的内部代号会 404。"},{kind:"tabs",tabs:[{id:"claude-code",label:"Claude Code",hint:"Anthropic 协议，Base URL 不带 /v1",blocks:[{kind:"steps",items:[{title:"设置环境变量",blocks:[{kind:"code",language:"bash",filename:"~/.zshrc",code:`export ANTHROPIC_BASE_URL="https://api.krisphyn.cc"
export ANTHROPIC_AUTH_TOKEN="sk-xxxxxxxx"
# 可选：显式指定模型（不填则用工具默认模型名）
export ANTHROPIC_MODEL="claude-sonnet-4-5"
export ANTHROPIC_SMALL_FAST_MODEL="claude-haiku-4-5"`}]},{title:"在项目目录启动",blocks:[{kind:"code",language:"bash",filename:"terminal",code:`cd your-project
claude`}]},{title:"（可选）写进配置文件",text:"也可以写进 ~/.claude/settings.json 的 env 字段，效果与导��环境变量相同。",blocks:[{kind:"code",language:"json",filename:"~/.claude/settings.json",code:`{
  "env": {
    "ANTHROPIC_BASE_URL": "https://api.krisphyn.cc",
    "ANTHROPIC_AUTH_TOKEN": "sk-xxxxxxxx"
  }
}`}]}]},{kind:"callout",tone:"tip",title:"模型名报「不存在」怎么办",text:"Claude Code 自带的默认模型名站内可能没有。把 ANTHROPIC_MODEL 指向模型广场里的实际名称即可；小模型同理改 ANTHROPIC_SMALL_FAST_MODEL。"},{kind:"callout",tone:"warn",title:"不要把 ANTHROPIC_BASE_URL 写成带 /v1",text:"Claude Code 会自己拼 /v1/messages。写成 https://api.krisphyn.cc/v1 会导致请求变成 /v1/v1/messages 而 404。"}]},{id:"codex",label:"OpenAI Codex CLI",hint:"OpenAI 协议，推荐 wire_api = responses",blocks:[{kind:"code",language:"toml",filename:"~/.codex/config.toml",code:`model = "gpt-5"
model_provider = "krisphyn"

[model_providers.krisphyn]
name = "Krisphyn"
base_url = "https://api.krisphyn.cc/v1"
env_key = "KRISPHYN_API_KEY"
wire_api = "responses"   # 若该模型只支持 chat 协议，改成 "chat"`},{kind:"code",language:"bash",filename:"terminal",code:`export KRISPHYN_API_KEY="sk-xxxxxxxx"
codex "帮我把这个函数重构一下"`},{kind:"list",items:["wire_api 决定协议：responses 走 /v1/responses，chat 走 /v1/chat/completions","本站同时支持两种协议，按模型实际能力选择即可","Codex 还会调用 /v1/responses/compact 与 /v1/alpha/search，若模型不支持会自动降级"]}]},{id:"cline",label:"Cline / Roo / Kilo",hint:"VS Code 插件，选 OpenAI Compatible",blocks:[{kind:"list",items:["打开插件设置，API Provider 选择「OpenAI Compatible」","Base URL 填 https://api.krisphyn.cc/v1","API Key 填 sk-xxxxxxxx","Model ID 填站内模型名，例如 gpt-4o-mini、claude-sonnet-4-5、deepseek-chat","需要图片输入时勾选「支持图像」并设置上下文长度","多个模型可以分别添加，方便在对话里切换"]},{kind:"callout",tone:"warn",title:"Model ID 必须精确匹配",text:"插件不会做模型校验，填错只会在请求时报 404 或「模型不存在」。建议直接从模型广场复制名称。"}]},{id:"cursor",label:"Cursor",blocks:[{kind:"steps",items:[{title:"打开设置",text:"Cursor Settings → Models → OpenAI API Key 区域。"},{title:"填入密钥与 Base URL",text:"API Key 填 sk-xxxxxxxx；勾选 Override OpenAI Base URL，填 https://api.krisphyn.cc/v1。"},{title:"添加自定义模型",text:"在模型列表 Add model，填站内真实模型名后启用；Cursor 会对未在列表中的模型名直接报错。"},{title:"（可选）配置 Anthropic 协议",text:"若要接 Claude 协议，在 Anthropic 区域填 Base URL https://api.krisphyn.cc（不带 /v1）与同一把密钥。"}]}]},{id:"continue",label:"Continue",blocks:[{kind:"code",language:"yaml",filename:"~/.continue/config.yaml",code:`name: krisphyn
version: 1.0.0
schema: v1
models:
  - name: GPT 4o mini
    provider: openai
    model: gpt-4o-mini
    apiBase: https://api.krisphyn.cc/v1
    apiKey: sk-xxxxxxxx
    roles: [chat, edit, apply]

  - name: Embedding
    provider: openai
    model: text-embedding-3-small
    apiBase: https://api.krisphyn.cc/v1
    apiKey: sk-xxxxxxxx
    roles: [embed]`},{kind:"text",text:"roles 决定该模型在 Continue 里承担的角色（对话、编辑、补全、向量）。填错的角色不会生效，多余的角色会浪费额度。"}]},{id:"aider",label:"Aider",blocks:[{kind:"code",language:"bash",filename:"terminal",code:`export OPENAI_API_BASE="https://api.krisphyn.cc/v1"
export OPENAI_API_KEY="sk-xxxxxxxx"

aider --model openai/gpt-4o-mini`},{kind:"callout",tone:"info",title:"模型前缀",text:"Aider 需要 provider 前缀（如 openai/xxx）。走 Anthropic 协议时用 anthropic/claude-sonnet-4-5，并配合 ANTHROPIC_BASE_URL。"}]},{id:"zed",label:"Zed",blocks:[{kind:"code",language:"json",filename:"~/.config/zed/settings.json",code:`{
  "language_models": {
    "openai": {
      "api_url": "https://api.krisphyn.cc/v1",
      "available_models": [
        { "name": "gpt-4o-mini", "max_tokens": 128000 }
      ]
    }
  }
}`}]},{id:"opencode",label:"OpenCode / 其他终端代理",blocks:[{kind:"code",language:"json",filename:"opencode.json",code:`{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "krisphyn": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Krisphyn",
      "options": {
        "baseURL": "https://api.krisphyn.cc/v1",
        "apiKey": "sk-xxxxxxxx"
      },
      "models": {
        "gpt-4o-mini": { "name": "GPT 4o mini" }
      }
    }
  }
}`},{kind:"text",text:"任何基于 OpenAI 兼容协议、允许自定义 baseURL 的终端代理都可以照此配置：指向本站、填密钥、列出模型名即可。"}]},{id:"desktop",label:"桌面客户端",hint:"Cherry Studio / NextChat / Chatbox / LobeChat",blocks:[{kind:"table",columns:["客户端","配置位置","Base URL 填法"],rows:[["Cherry Studio","设置 → 模型服务 → 添加提供商（OpenAI 兼容）","https://api.krisphyn.cc/v1"],["NextChat","设置 → 自定义接口","https://api.krisphyn.cc（客户端会补 /v1）"],["Chatbox","设置 → 模型 → OpenAI API 兼容","https://api.krisphyn.cc/v1"],["LobeChat","服务商 → OpenAI → 代理地址","https://api.krisphyn.cc/v1"]]},{kind:"list",items:["API Key 统一填 sk-xxxxxxxx","模型通常需要手动添加：客户端自带的列表是上游官方模型名，站内不一定存在","部分客户端默认带 /v1/chat/completions 后缀，Base URL 填到 /v1 即可，不要再重复写路径"]}]},{id:"server",label:"自建服务 / 服务端",hint:"Open WebUI / Dify / LangChain / LlamaIndex",blocks:[{kind:"code",language:"bash",filename:"open-webui",code:`docker run -d -p 3000:8080 \\
  -e OPENAI_API_BASE_URL="https://api.krisphyn.cc/v1" \\
  -e OPENAI_API_KEY="sk-xxxxxxxx" \\
  -v open-webui:/app/backend/data \\
  --name open-webui \\
  ghcr.io/open-webui/open-webui:main`},{kind:"code",language:"python",filename:"langchain_example.py",code:`from langchain_openai import ChatOpenAI

llm = ChatOpenAI(
    model="gpt-4o-mini",
    api_key="sk-xxxxxxxx",
    base_url="https://api.krisphyn.cc/v1",
    temperature=0.3,
    max_output_tokens=2048,
)

print(llm.invoke("用一句话介绍你自己").content)`},{kind:"list",items:["Dify：设置 → 模型供应商 → OpenAI-API-compatible，Base URL 填 https://api.krisphyn.cc/v1，模型名照抄站内名称","服务端集成一律用密钥而不是账号密码：密钥可单独限额、单独吊销、单独看日志","需要流式输出时把 stream 设为 true，服务端返回标准 SSE","批量任务建议串行或小并发：站内共用并发池，打满会排队甚至 429"]}]},{id:"routing",label:"分组与回退顺序",hint:"一个密钥可以绑定多个分组",blocks:[{kind:"text",text:"创建或编辑密钥时，「分组」支持多选，选择顺序即回退顺序。选中的分组会依次尝试：当前分组没有该模型的可用渠道时自动切到下一个分组；一旦某个分组成功返回，就用该分组计费。"},{kind:"list",items:["只选一个分组 = 传统行为：该密钥只能用这个分组的模型与倍率","选多个分组 = 按顺序回退：适合「主用便宜分组、兜底高质量分组」的场景","令牌列表的分组列会显示 `分组A → 分组B` 的实际顺序，鼠标悬停可看完整说明","多分组令牌会开启跨分组重试：同分组内先用完重试次数，再切到下一分组","任一分组内无可用模型时，模型清单按所选分组的并集计算"]},{kind:"callout",tone:"tip",title:"推荐搭配",text:"把「稳定但贵」的分组放在第一位、「便宜但偶发 503」的分组放后面，既省钱又不会因为单分组抖动而大面积失败。"}]}]}]},{id:"params",icon:"sliders",title:"参数详解",summary:"按接口类型列出常用参数、类型与取值建议。未列出的字段会按上游协议原样透传。",blocks:[{kind:"callout",tone:"info",title:"参数以「上游协议」为准",text:"本站是网关层，会把你传的参数透传给对应上游。因此参数是否生效取决于该模型本身的能力：同一个 temperature，推理模型可能忽略它。"},{kind:"tabs",tabs:[{id:"chat",label:"对话 /v1/chat/completions",blocks:[{kind:"params",caption:"请求体主要字段",rows:[{name:"model",type:"string",required:!0,description:"站内模型名，必须与模型广场完全一致。"},{name:"messages",type:"array",required:!0,description:"消息数组。role 可取 system / user / assistant / tool / developer；content 可以是字符串，也可以是内容数组（多模态）。"},{name:"stream",type:"boolean",description:"是否流式。开启后返回 SSE：每行 data: 开头，最后 data: [DONE] 结束；中断后已发送内容不会回滚。"},{name:"stream_options",type:"object",description:'{ "include_usage": true } 可在流式结束时补一条 usage 消息，适合统计真实 token 消耗。'},{name:"temperature",type:"number",description:"采样温度，0～2。代码、抽取、结构化任务建议 0～0.3；创意写作可以 0.8 以上。"},{name:"top_p",type:"number",description:"核采样，0～1。与 temperature 一般只调一个，同时调容易互相干扰。"},{name:"max_tokens",type:"integer",description:"最大输出 token（部分新模型用 max_completion_tokens）。推理模型的思考 token 也可能计入其中，注意留足余量。"},{name:"presence_penalty",type:"number",description:"话题重复惩罚，-2～2。调大可鼓励模型聊新话题。"},{name:"frequency_penalty",type:"number",description:"词频重复惩罚，-2～2。抑制复读、套话。"},{name:"stop",type:"string | string[]",description:"停止序列。可以传数组，最多 4 个。"},{name:"n",type:"integer",description:"生成候选数。>1 会按倍数计费，多数场景保持 1。"},{name:"seed",type:"integer",description:"随机种子。同一模型 + 同一 seed 通常能复现结果，但并非所有上游都保证。"},{name:"tools",type:"array",description:"函数调用工具定义，遵循 OpenAI 的 JSON Schema；function name 建议用 snake_case。"},{name:"tool_choice",type:"string | object",description:"auto（模型自选）/ none（禁用）/ required（必须调用）/ 指定某个 function。"},{name:"parallel_tool_calls",type:"boolean",description:"是否允许一次返回多个工具调用，链式 Agent 场景建议开启。"},{name:"response_format",type:"object",description:'{ "type": "json_object" } 要求输出 JSON；需要严格 schema 时可用 json_schema 模式。'},{name:"reasoning_effort",type:"string",description:"思考强度 low / medium / high（推理模型支持），在速度与质量之间取舍；游乐场里对应「思考强度」选项。"},{name:"user",type:"string",description:"终端用户标识，便于上游做风控与统计，站内不强制。"}]},{kind:"code",language:"json",filename:"chat-request.json",code:`{
  "model": "gpt-4o-mini",
  "messages": [{"role": "user", "content": "把这段日志按级别分组并给出统计"}],
  "stream": true,
  "temperature": 0.2,
  "max_tokens": 1024,
  "stream_options": {"include_usage": true}
}`},{kind:"code",language:"python",filename:"tool_call.py",code:`from openai import OpenAI

client = OpenAI(api_key="sk-xxxxxxxx", base_url="https://api.krisphyn.cc/v1")

tools = [{
    "type": "function",
    "function": {
        "name": "get_weather",
        "description": "查询城市天气",
        "parameters": {
            "type": "object",
            "properties": {"city": {"type": "string"}},
            "required": ["city"],
        },
    },
}]

resp = client.chat.completions.create(
    model="gpt-4o-mini",
    messages=[{"role": "user", "content": "北京今天天气怎么样"}],
    tools=tools,
)

if resp.choices[0].message.tool_calls:
    call = resp.choices[0].message.tool_calls[0]
    print(call.function.name, call.function.arguments)`}]},{id:"multimodal",label:"图片输入",blocks:[{kind:"text",text:"content 传数组，图片用 image_url 结构，支持公网 URL 或 data:base64；也支持上传文件（file）类型，由上游自行处理。"},{kind:"code",language:"json",filename:"vision-request.json",code:`{
  "model": "gpt-4o-mini",
  "messages": [
    {
      "role": "user",
      "content": [
        {"type": "text", "text": "这张报错截图里有什么问题？"},
        {"type": "image_url", "image_url": {"url": "https://example.com/a.png"}}
      ]
    }
  ]
}`},{kind:"code",language:"python",filename:"vision_base64.py",code:`import base64

with open("screenshot.png", "rb") as fh:
    data = base64.b64encode(fh.read()).decode()

resp = client.chat.completions.create(
    model="gpt-4o-mini",
    messages=[{
        "role": "user",
        "content": [
            {"type": "text", "text": "描述这张图"},
            {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{data}"}},
        ],
    }],
)`},{kind:"callout",tone:"warn",title:"视觉输入要额外注意",text:"不是所有模型都支持图片；图片按视觉 token 计费，一张 4K 截图可能比几千字文本还贵，建议先缩放到 1024px 级别再发送。"}]},{id:"anthropic",label:"Claude /v1/messages",blocks:[{kind:"params",caption:"与 OpenAI 协议的主要差异",rows:[{name:"model",type:"string",required:!0,description:"站内模型名，例如 claude-sonnet-4-5。"},{name:"max_tokens",type:"integer",required:!0,description:"必填项，不填直接被上游拒绝。"},{name:"system",type:"string",description:"系统提示词独立字段；messages 只接受 user / assistant。"},{name:"messages[].content",type:"string | array",description:'字符串，或 [{type:"text"},{type:"image",source:{type:"base64",media_type,data}}] 数组。'},{name:"tools",type:"array",description:"结构为 {name, description, input_schema}。"},{name:"tool_choice",type:"object",description:'{ "type": "auto" | "any" | "tool", "name": ... }。'},{name:"stream",type:"boolean",description:"SSE 事件：message_start → content_block_start → content_block_delta → message_delta → message_stop。"},{name:"thinking",type:"object",description:"扩展思考开关；开启后会额外返回 thinking 块并产生额外 token 消耗。"}]},{kind:"code",language:"bash",filename:"messages.sh",code:`curl https://api.krisphyn.cc/v1/messages \\
  -H "x-api-key: sk-xxxxxxxx" \\
  -H "anthropic-version: 2023-06-01" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "claude-sonnet-4-5",
    "max_tokens": 2048,
    "system": "你是一个严谨的代码审查助手",
    "messages": [{"role": "user", "content": "帮我看看这段 SQL"}]
  }'`},{kind:"callout",tone:"info",title:"两种鉴权头都接受",text:"Authorization: Bearer sk-xxx 与 Anthropic 官方的 x-api-key: sk-xxx 都可以。Claude Code 用的是 ANTHROPIC_AUTH_TOKEN，落到请求上就是 Authorization 头。"}]},{id:"embedding",label:"向量 /v1/embeddings",blocks:[{kind:"params",rows:[{name:"model",type:"string",required:!0,description:"向量模型名，例如 text-embedding-3-small。"},{name:"input",type:"string | string[]",required:!0,description:"单条或批量文本。批量建议一次不超过 96 条，超长会被上游拒绝。"},{name:"encoding_format",type:"string",description:"float（默认）或 base64，可减少传输体积。"},{name:"dimensions",type:"integer",description:"部分模型支持指定输出维度，可显著降低存储与检索成本。"},{name:"user",type:"string",description:"终端用户标识，便于上游风控。"}]},{kind:"code",language:"python",filename:"embedding.py",code:`from openai import OpenAI

client = OpenAI(api_key="sk-xxxxxxxx", base_url="https://api.krisphyn.cc/v1")

resp = client.embeddings.create(
    model="text-embedding-3-small",
    input=["第一段文本", "第二段文本"],
)

for item in resp.data:
    print(item.index, len(item.embedding))`}]},{id:"image",label:"图像 /v1/images/generations",blocks:[{kind:"params",rows:[{name:"model",type:"string",required:!0,description:"图像模型名，需在「图像」类型分组内可用。"},{name:"prompt",type:"string",required:!0,description:"提示词。把主体、风格、构图、光线、镜头写全，效果差别很大。"},{name:"n",type:"integer",description:"生成张数，按张计费。"},{name:"size",type:"string",description:"如 1024x1024、1792x1024，取值取决于模型。"},{name:"quality",type:"string",description:"standard / hd 等，按模型支持情况传递。"},{name:"response_format",type:"string",description:"url（默认）或 b64_json。"},{name:"user",type:"string",description:"终端用户标识。"}]},{kind:"code",language:"bash",filename:"image.sh",code:`curl https://api.krisphyn.cc/v1/images/generations \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gpt-image-1",
    "prompt": "赛博朋克风格���雨夜的东京街头，霓虹反射在湿滑路面，电影感构图",
    "n": 1,
    "size": "1024x1024"
  }'`},{kind:"callout",tone:"warn",title:"图像需要图像分组",text:"调用图像模型时，密钥所在分组必须被标记为图像类型，否则会返回 503「无可用渠道」。站内媒体处理页只会列出打了对应标签的分组与模型。"}]},{id:"audio",label:"语音 /v1/audio/*",blocks:[{kind:"params",caption:"语音合成 POST /v1/audio/speech",rows:[{name:"model",type:"string",required:!0,description:"语音合成模型名。"},{name:"input",type:"string",required:!0,description:"要合成的文本，长度上限取决于模型。"},{name:"voice",type:"string",required:!0,description:"音色名，可用 GET /v1/voices 查询。"},{name:"response_format",type:"string",description:"mp3 / opus / aac / flac / wav / pcm，默认 mp3。"},{name:"speed",type:"number",description:"语速，0.25～4.0。"}]},{kind:"code",language:"bash",filename:"speech.sh",code:`curl https://api.krisphyn.cc/v1/audio/speech \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"tts-1","input":"你好，世界","voice":"alloy","response_format":"mp3"}' \\
  --output hello.mp3`},{kind:"code",language:"bash",filename:"transcription.sh",code:`# 转写与翻译使用 multipart/form-data
curl https://api.krisphyn.cc/v1/audio/transcriptions \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -F "file=@meeting.mp3" \\
  -F "model=whisper-1" \\
  -F "language=zh" \\
  -F "response_format=json"`},{kind:"list",items:["转写支持的 response_format：json / text / srt / vtt","音频文件建议 25MB 以内、分段上传，长音频容易超时","语音类模型需要在「音频」类型分组内可用"]}]},{id:"video",label:"视频任务 /v1/videos",blocks:[{kind:"text",text:"视频是异步任务：先提交，拿到任务标识后轮询。具体可填字段由后端任务插件定义，可在「任务日志」里看到实际提交与结算明细。"},{kind:"code",language:"bash",filename:"video-task.sh",code:`# 1) 提交任务
curl https://api.krisphyn.cc/v1/videos \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"sora-2","prompt":"一只橘猫在窗台上伸懒腰","duration":5}'

# 2) 轮询结果：status 为 queued / in_progress / completed / failed
curl https://api.krisphyn.cc/v1/videos/<task_id> \\
  -H "Authorization: Bearer sk-xxxxxxxx"`},{kind:"code",language:"python",filename:"video_poll.py",code:`import time
import requests

BASE = "https://api.krisphyn.cc"
HEADERS = {"Authorization": "Bearer sk-xxxxxxxx"}

task = requests.post(
    f"{BASE}/v1/videos",
    headers={**HEADERS, "Content-Type": "application/json"},
    json={"model": "sora-2", "prompt": "一只橘猫在窗台上伸懒腰", "duration": 5},
).json()

task_id = task.get("id") or task.get("task_id")
delay = 5
while True:
    state = requests.get(f"{BASE}/v1/videos/{task_id}", headers=HEADERS).json()
    status = state.get("status")
    if status in ("completed", "failed"):
        print(status, state.get("url") or state.get("error"))
        break
    time.sleep(delay)
    delay = min(delay * 1.5, 30)`},{kind:"callout",tone:"info",title:"轮询建议",text:"先 5 秒查一次，之后指数退避到 15～30 秒。失败任务按结算规则退款，无需重复提交；重复提交会重复计费。"}]},{id:"tts-native",label:"原生异步语音",blocks:[{kind:"text",text:"除 OpenAI 兼容的 /v1/audio/speech 外，本站还提供上游原生异步语音协议，适合长文本、批量合成与自定义音色。"},{kind:"table",columns:["接口","方法","说明"],rows:[["/v1/tts","POST","提交合成任务，返回任务标识"],["/v1/tts/stream","POST","流式合成，直接返回音频流"],["/v1/speech/results?uuid=...","GET","轮询任务结果；只能查询自己提交的任务"],["/v1/voices","GET","可用音色列表"]]},{kind:"code",language:"json",filename:"tts-native.json",code:`{
  "model": "doubao-tts",
  "text": "需要合成的长文本内容",
  "voice": "zh_female_qingxin",
  "format": "mp3",
  "speed": 1.0,
  "stream": false
}`},{kind:"callout",tone:"tip",title:"什么时候用原生协议",text:"短句、只要 mp3：用 /v1/audio/speech 最省事。需要长文本、批量、多种音色或上游特有参数：用 /v1/tts 异步提交再轮询。"}]}]}]},{id:"errors",icon:"bug",title:"报错与排查",summary:"先看状态码与 message，再看渠道与分组；每条请求都能在日志里查到 request id。",blocks:[{kind:"table",columns:["状态码","典型 message","原因","处理方式"],rows:[["400","invalid request body / 参数校验失败","请求体字段缺失、类型不对，或参数不被该模型支持","对照参数详解检查 JSON；messages 必须是数组"],["401","invalid access token","未带密钥、密钥拼错、密钥已被删除","确认 Authorization: Bearer sk-xxx；密钥只在创建时显示一次"],["403","无权访问该分组 / 用户额度不足","密钥分组无权调用该模型，或余额与订阅额度都已用完","换对应分组的密钥，或在钱包充值 / 购买订阅"],["403","该分组需先完成身份声明","分组被标记为需声明，未完成「非中国大陆用户身份声明」","前往个人资料页完成声明后重试"],["404","model not found","模型名写错，或该模型不在当前分组","用 GET /v1/models 拉当前可用模型，复制完整名称"],["413","request entity too large","请求体过大（超长上下文或大图 base64）","裁剪上下文、压缩图片，或改用文件型输入"],["429","并发排队超时 / 触发速率限制","全站并发池打满、排队超时，或短时间请求过密","指数退避重试；见下方退避示例"],["500","上游返回错误 / relay error","上游服务异常，或参数不被上游接受","记录 request id 后重试；持续失败请把 request id 提供给管理员"],["502","bad gateway","网关到上游的连接被重置或超时","稍后重试；频繁出现说明上游不稳定"],["503","当前分组没有可用渠道","该模型在当前分组下没有可用渠道，或渠道全部被禁用","稍后重试，或换分组 / 换模型；多分组令牌会自动回退"]]},{kind:"callout",tone:"tip",title:"排查顺序",text:"① 看 HTTP 状态码与响应体 message → ② 拿 request id 去「使用日志」查这一条的渠道、分组与 token 用量 → ③ 判断是「请求侧问题」还是「渠道侧问题」→ ④ 请求侧改参数，渠道侧换分组或等渠道恢复。"},{kind:"list",items:["「无可用渠道」不是密钥问题，而是这个分组的渠道侧没有对应模型的可用通道","「上游返回错误」说明请求已到达渠道，是上游服务或参数的问题","「额度不足」= 余额与订阅额度都耗尽，充值或订阅后立即恢复","「无权访问该分组」= 密钥绑定的分组里没有这个模型，或该模型不在你的可用范围","流式请求中途断开时，已返回的内容不会回滚，按已产生的 token 计费","同一个模型偶发 503 但其他分组正常：给密钥多绑一个分组做回退即可"]},{kind:"code",language:"python",filename:"retry_with_backoff.py",code:`import random
import time

from openai import APIStatusError, OpenAI

client = OpenAI(api_key="sk-xxxxxxxx", base_url="https://api.krisphyn.cc/v1")

RETRYABLE = (429, 500, 502, 503)


def chat(messages, retries=4):
    for attempt in range(retries):
        try:
            return client.chat.completions.create(
                model="gpt-4o-mini",
                messages=messages,
            )
        except APIStatusError as exc:
            # 只有 429 与 5xx 值得重试；4xx 多半是请求本身有问题
            if exc.status_code in RETRYABLE and attempt < retries - 1:
                delay = min(2 ** attempt + random.random(), 30)
                time.sleep(delay)
                continue
            raise


print(chat([{"role": "user", "content": "你好"}]))`},{kind:"code",language:"javascript",filename:"retry.mjs",code:`import OpenAI from 'openai'

const client = new OpenAI({
  apiKey: 'sk-xxxxxxxx',
  baseURL: 'https://api.krisphyn.cc/v1',
})

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function chat(messages, retries = 4) {
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      return await client.chat.completions.create({
        model: 'gpt-4o-mini',
        messages,
      })
    } catch (err) {
      const status = err?.status
      const retryable = [429, 500, 502, 503].includes(status)
      if (!retryable || attempt === retries - 1) throw err
      await sleep(Math.min(2 ** attempt * 1000 + Math.random() * 500, 30000))
    }
  }
}`},{kind:"callout",tone:"danger",title:"不要无延迟重试",text:"429 后立刻重试会继续占满并发池，形成雪崩。必须带指数退避，并给重试设置上限；同时不要在多线程里同时打满。"},{kind:"code",language:"bash",filename:"debug-curl.sh",code:`# 最短排查链路：拿状态码、响应体、request id
curl -sS -D - https://api.krisphyn.cc/v1/chat/completions \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"gpt-4o-mini","messages":[{"role":"user","content":"hi"}]}' \\
  | tee /tmp/resp.txt

# 响应体里的 error.message 是最直接的线索`}]},{id:"billing",icon:"wallet",title:"计费与额度",summary:"先扣订阅额度，再扣余额；不同模态的计费口径不一样。",blocks:[{kind:"table",columns:["类型","计费方式","说明"],rows:[["文本","按 token","输入、输出、缓存命中、缓存写入分别计价，再乘模型倍率与分组倍率"],["图像","按张 / 按次","不同尺寸与质量价格不同，n 张按 n 倍计费"],["语音合成","按字符 / 按次","由对应渠道定价决定"],["语音识别","按音频时长","按秒计价"],["视频任务","按秒 / 按次","由任务插件定义；失败按规则退款"]]},{kind:"list",items:["余额、订阅额度、消费明细分别在「钱包」「订阅与支付」「使用日志」查看","缓存命中价格远低于普通输入，长上下文反复对话时建议复用相同前缀","订阅额度优先于余额消耗；额度套餐到期后按套餐规则处理未用完部分","分组倍率与模型倍率相乘得到最终单价，换分组会直接改变账单","失败请求通常不计费；流式请求按已产生的 token 计费"]},{kind:"callout",tone:"info",title:"日志里为什么是「-」",text:"失败请求、退款记录，以及按任务计费但尚未结算的条目，都会显示为无成本；结算完成后日志会体现真实用量。"}]},{id:"limits",icon:"gauge",title:"并发、回退与优先通行证",summary:"全站共用一个并发池；多分组密钥可按顺序回退；优先通行证只改变排队顺序，不预留独立额度。",blocks:[{kind:"text",text:"全站共用一个并发池，分组可单独限制并发数。并发已满时请求进入等待队列，排队超过上限时间仍未拿到槽位会返回 429。"},{kind:"list",items:["多分组令牌：按选择的分组顺序回退，当前分组没有可用渠道时自动切下一个","多分组令牌会开启跨分组重试：同分组内先用完重试次数，再切到下一分组","优先通行证（订阅类型之一）不提供额度、不改变计费，只让持证请求在池子满时优先拿到槽位","是否享受优先在每次请求时判定，只对请求发生时刻生效中的通行证有效","使用日志里每条记录会标注请求发生时是否持有通行证（金色「优先通行证」标签）","客户端遇到 429 请指数退避，避免同一时刻大量请求打满并发"]},{kind:"callout",tone:"info",title:"如何查看自己是否持有通行证",text:"在「订阅与支付」查看订阅列表，通行证套餐会显示金色「优先通行证」标签。"}]}]},F={zhCN:G,zhTW:G,en:D,fr:D,ja:D,ru:D,vi:D},$={rocket:n.A,terminal:i.A,wrench:o.A,sliders:r.A,bug:l.A,wallet:c.A,gauge:d.A,help:p.A},W=["primary","chart-1","chart-2","chart-3","chart-4","chart-5","info","success"],Y=function(){let{t:e,i18n:t}=(0,k.B)(),{status:s}=(0,A.s)(),o=(0,g.useMemo)(()=>{var e;return e=t.resolvedLanguage||t.language||"en",F[(0,w.LL)(e)]??F.en},[t.resolvedLanguage,t.language]),[r,l]=(0,g.useState)(""),[c,d]=(0,g.useState)(o.sections[0]?.id??""),p=(0,g.useRef)(null),_=(0,g.useMemo)(()=>"u"<typeof window?"https://api.krisphyn.cc":window.location.origin,[]),C=(0,g.useMemo)(()=>{let e=r.trim().toLowerCase();return e?o.sections.filter(t=>t.title.toLowerCase().includes(e)||(t.summary??"").toLowerCase().includes(e)||JSON.stringify(t.blocks).toLowerCase().includes(e)):o.sections},[o.sections,r]);(0,g.useEffect)(()=>{d(o.sections[0]?.id??"")},[o]),(0,g.useEffect)(()=>{let e=p.current;if(!e)return;let t=new IntersectionObserver(e=>{let t=e.filter(e=>e.isIntersecting).sort((e,t)=>e.boundingClientRect.top-t.boundingClientRect.top);t[0]?.target.id&&d(t[0].target.id)},{rootMargin:"-120px 0px -65% 0px",threshold:0});return C.forEach(s=>{let a=e.querySelector(`#doc-section-${s.id}`);a&&t.observe(a)}),()=>t.disconnect()},[C]);let N=s?.system_name||"Krisphyn API";return(0,a.jsx)(b.si,{children:(0,a.jsxs)("div",{className:"mx-auto w-full max-w-7xl space-y-6",children:[(0,a.jsxs)("div",{className:"from-primary/10 via-chart-2/8 to-chart-4/10 border-border/60 relative overflow-hidden rounded-2xl border bg-gradient-to-br p-5 sm:p-7",children:[(0,a.jsx)("div",{className:"bg-primary/20 pointer-events-none absolute -top-24 -right-16 size-64 rounded-full blur-3xl"}),(0,a.jsxs)("div",{className:"relative space-y-4",children:[(0,a.jsxs)("div",{className:"flex flex-wrap items-center gap-2",children:[(0,a.jsx)(f.f,{tone:"primary",size:"title",children:(0,a.jsx)(m.A,{})}),(0,a.jsxs)("div",{children:[(0,a.jsx)("h1",{className:"text-xl font-semibold tracking-tight sm:text-2xl",children:o.title}),(0,a.jsx)("p",{className:"text-muted-foreground mt-1 max-w-3xl text-xs leading-relaxed sm:text-sm",children:o.subtitle}),o!==F.en||["en"].includes((0,w.LL)(t.resolvedLanguage||t.language||"en"))?null:(0,a.jsx)("p",{className:"text-muted-foreground/80 mt-1 text-[11px]",children:e("This page is available in Chinese and English only.")})]})]}),(0,a.jsxs)("div",{className:"grid gap-2.5 sm:grid-cols-3",children:[(0,a.jsxs)("div",{className:"bg-background/80 border-border/50 flex min-w-0 items-center gap-2 rounded-xl border p-2.5 backdrop-blur",children:[(0,a.jsx)(f.f,{tone:"chart-1",size:"sm",children:(0,a.jsx)(i.A,{})}),(0,a.jsxs)("div",{className:"min-w-0 flex-1",children:[(0,a.jsx)("p",{className:"text-muted-foreground text-[10px] font-medium tracking-wider uppercase",children:o.quickInfo.baseUrlLabel}),(0,a.jsx)("p",{className:"truncate font-mono text-xs font-medium",children:_})]}),(0,a.jsx)(y.i,{value:_,variant:"outline",className:"size-7 shrink-0",iconClassName:"size-3.5",tooltip:e("Copy")})]}),(0,a.jsxs)("div",{className:"bg-background/80 border-border/50 flex min-w-0 items-center gap-2 rounded-xl border p-2.5 backdrop-blur",children:[(0,a.jsx)(f.f,{tone:"chart-3",size:"sm",children:(0,a.jsx)(u.A,{})}),(0,a.jsxs)("div",{className:"min-w-0 flex-1",children:[(0,a.jsx)("p",{className:"text-muted-foreground text-[10px] font-medium tracking-wider uppercase",children:o.quickInfo.keyLabel}),(0,a.jsx)("p",{className:"truncate text-xs",children:o.quickInfo.keyHint})]}),(0,a.jsx)(x.A,{className:"text-muted-foreground size-4 shrink-0"})]}),(0,a.jsxs)("div",{className:"bg-background/80 border-border/50 flex min-w-0 items-center gap-2 rounded-xl border p-2.5 backdrop-blur",children:[(0,a.jsx)(f.f,{tone:"chart-2",size:"sm",children:(0,a.jsx)(n.A,{})}),(0,a.jsxs)("div",{className:"min-w-0 flex-1",children:[(0,a.jsx)("p",{className:"text-muted-foreground text-[10px] font-medium tracking-wider uppercase",children:o.quickInfo.modelLabel}),(0,a.jsx)("p",{className:"truncate text-xs",children:o.quickInfo.modelHint})]}),(0,a.jsx)(x.A,{className:"text-muted-foreground size-4 shrink-0"})]})]})]})]}),(0,a.jsxs)("div",{className:"flex flex-col gap-6 lg:flex-row",children:[(0,a.jsx)("aside",{className:"hidden w-56 shrink-0 lg:block",children:(0,a.jsxs)("div",{className:"lg:sticky lg:top-24",children:[(0,a.jsxs)("div",{className:"relative mb-2",children:[(0,a.jsx)(h.A,{className:"text-muted-foreground absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"}),(0,a.jsx)(v.p,{value:r,onChange:e=>l(e.target.value),placeholder:e("Search docs"),className:"h-8 pl-8 text-xs","aria-label":e("Search docs")})]}),(0,a.jsxs)("nav",{className:"space-y-0.5",children:[C.map((e,t)=>{let s=$[e.icon],n=c===e.id;return(0,a.jsxs)("button",{type:"button",onClick:()=>{var t;let s;return t=e.id,s=p.current?.querySelector(`#doc-section-${t}`),void(s?.scrollIntoView({behavior:"smooth",block:"start"}),d(t))},className:(0,j.cn)("group flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors",n?"bg-primary/10 text-foreground font-medium":"text-muted-foreground hover:bg-muted/60 hover:text-foreground"),children:[(0,a.jsx)(f.f,{tone:W[t%W.length],size:"xs",children:(0,a.jsx)(s,{})}),(0,a.jsx)("span",{className:"truncate",children:e.title})]},e.id)}),0===C.length?(0,a.jsx)("p",{className:"text-muted-foreground px-2 py-3 text-xs",children:e("No results")}):null]})]})}),(0,a.jsxs)("div",{ref:p,className:"min-w-0 flex-1 space-y-4",children:[C.map((e,t)=>{let s;return(0,a.jsxs)("section",{id:`doc-section-${e.id}`,className:"border-border/60 bg-card scroll-mt-24 overflow-hidden rounded-2xl border",children:[(0,a.jsxs)("header",{className:"border-border/50 from-muted/40 flex items-start gap-3 border-b bg-gradient-to-r to-transparent p-4 sm:p-5",children:[(0,a.jsx)(f.f,{tone:W[t%W.length],size:"md",children:(s=$[e.icon],(0,a.jsx)(s,{}))}),(0,a.jsxs)("div",{className:"min-w-0",children:[(0,a.jsx)("h2",{className:"text-base font-semibold tracking-tight",children:e.title}),e.summary?(0,a.jsx)("p",{className:"text-muted-foreground mt-1 text-xs leading-relaxed",children:e.summary}):null]})]}),(0,a.jsx)("div",{className:"space-y-3 p-4 sm:p-5",children:e.blocks.map(e=>(0,a.jsx)(K,{block:e},R(e)))})]},e.id)}),(0,a.jsxs)("p",{className:"text-muted-foreground py-6 text-center text-xs",children:[N," · ",o.title]})]})]})]})})}},38778(e,t,s){let a=(0,s(9781).A)("book-open",[["path",{d:"M12 5v16",key:"1f6ucr"}],["path",{d:"M20.001 19A2 2 0 0022 17V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2z",key:"1fyvmf"}]]);s.d(t,{},{A:a})},55972(e,t,s){let a=(0,s(9781).A)("bug",[["path",{d:"M12 20v-9",key:"1qisl0"}],["path",{d:"M14 7a4 4 0 0 1 4 4v3a6 6 0 0 1-12 0v-3a4 4 0 0 1 4-4z",key:"uouzyp"}],["path",{d:"M14.12 3.88 16 2",key:"qol33r"}],["path",{d:"M21 21a4 4 0 0 0-3.81-4",key:"1b0z45"}],["path",{d:"M21 5a4 4 0 0 1-3.55 3.97",key:"5cxbf6"}],["path",{d:"M22 13h-4",key:"1jl80f"}],["path",{d:"M3 21a4 4 0 0 1 3.81-4",key:"1fjd4g"}],["path",{d:"M3 5a4 4 0 0 0 3.55 3.97",key:"1d7oge"}],["path",{d:"M6 13H2",key:"82j7cp"}],["path",{d:"m8 2 1.88 1.88",key:"fmnt4t"}],["path",{d:"M9 7.13V6a3 3 0 1 1 6 0v1.13",key:"1vgav8"}]]);s.d(t,{},{A:a})},47296(e,t,s){let a=(0,s(9781).A)("key-round",[["path",{d:"M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z",key:"1s6t7t"}],["circle",{cx:"16.5",cy:"7.5",r:".5",fill:"currentColor",key:"w0ekpg"}]]);s.d(t,{},{A:a})},98721(e,t,s){let a=(0,s(9781).A)("sliders-horizontal",[["path",{d:"M10 5H3",key:"1qgfaw"}],["path",{d:"M12 19H3",key:"yhmn1j"}],["path",{d:"M14 3v4",key:"1sua03"}],["path",{d:"M16 17v4",key:"1q0r14"}],["path",{d:"M21 12h-9",key:"1o4lsq"}],["path",{d:"M21 19h-5",key:"1rlt1p"}],["path",{d:"M21 5h-7",key:"1oszz2"}],["path",{d:"M8 10v4",key:"tgpxqk"}],["path",{d:"M8 12H3",key:"a7s4jb"}]]);s.d(t,{},{A:a})}}]);