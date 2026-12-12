import { COPY } from './copy.js';

/**
 * [P100 · owner, Prompt 94] The one page that runs Meta's Embedded Signup. It is served by the API (not the app), needs
 * no session (the one-time token in its address is the rep), and so opens in any browser: a tab beside the app, Safari
 * when the installed app cannot host Meta's popup, or a computer while the phone scans Meta's QR code.
 *
 * It loads Meta's script from connect.facebook.net and nothing else, calls FB.login with the sign-up configuration for
 * WhatsApp Business app users (featureType "whatsapp_business_app_onboarding"), listens for Meta's WA_EMBEDDED_SIGNUP
 * message for the account and number ids, and posts them with the code to Tovira. No message is ever sent from here.
 */
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const STYLE = `
*{box-sizing:border-box}html,body{margin:0}
body{font-family:Geist,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;background:#FAFAFA;color:#0A0A0A;line-height:1.5;-webkit-font-smoothing:antialiased}
main{max-width:480px;margin:0 auto;padding:40px 20px 56px}
h1{font-size:28px;line-height:1.15;font-weight:600;letter-spacing:-0.02em;margin:0 0 16px}
p{font-size:16px;margin:0 0 14px}
mark{background:#FFE45C;color:#0A0A0A;padding:0 4px;border-radius:4px}
ul{margin:0 0 20px;padding-left:20px}li{margin:0 0 8px}
button,a.btn{display:block;width:100%;min-height:52px;border-radius:14px;border:0;background:#0A0A0A;color:#FFFFFF;font:inherit;font-weight:600;font-size:16px;text-align:center;text-decoration:none;padding:14px 16px;cursor:pointer}
button[disabled]{opacity:.5;cursor:default}
.note{color:#5A5A5F;font-size:15px}
.box{background:#FFFFFF;border:1px solid #E6E6E6;border-radius:20px;padding:20px;margin:0 0 20px}
[hidden]{display:none!important}
`;

export interface WindowPageInput { live: boolean; token: string; appId: string; configId: string; graphVersion: string; appUrl: string; nonce: string }

export function windowPage(i: WindowPageInput): string {
  const head = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>Connect WhatsApp · Tovira</title><style nonce="${i.nonce}">${STYLE}</style></head><body><main>`;
  const back = `<a class="btn" href="${esc(i.appUrl)}">Back to Tovira</a>`;
  if (!i.live) return `${head}<h1>This link has expired</h1><p>${esc(COPY.linkExpired)}</p>${back}</main></body></html>`;
  const copy = { cancelled: COPY.cancelled, taken: COPY.numberTaken, not_business_app: COPY.notBusinessApp, expired: COPY.linkExpired, meta: COPY.metaFailed };
  return `${head}
<section id="s-start">
  <h1>Connect your <mark>WhatsApp Business</mark> app</h1>
  <div class="box">
    <p>Next, WhatsApp asks you to log in with Facebook and confirm your number.</p>
    <ul>
      <li>On this phone: WhatsApp sends you a message with a code to confirm.</li>
      <li>On another screen: scan the QR code with your WhatsApp Business app.</li>
    </ul>
    <p class="note">Tovira only receives. It never sends a message and never replies for you. You keep using your WhatsApp Business app as before.</p>
  </div>
  <button id="go" type="button" disabled>Continue with WhatsApp</button>
</section>
<section id="s-wait" hidden><h1>Finishing up</h1><p>Keep this page open for a moment.</p></section>
<section id="s-done" hidden><h1>WhatsApp is <mark>connected</mark></h1><p>Go back to Tovira and choose which clients it follows. Tovira reads nothing until you choose.</p>${back}</section>
<section id="s-fail" hidden><h1>That did not connect</h1><p id="why"></p><button id="again" type="button">Try again</button><p class="note" style="margin-top:14px">If you use normal WhatsApp, you can export a chat and send it to Tovira instead.</p></section>
<script nonce="${i.nonce}">
(function(){
  var T=${JSON.stringify(i.token)},APP=${JSON.stringify(i.appId)},CFG=${JSON.stringify(i.configId)},VER=${JSON.stringify(i.graphVersion)},COPY=${JSON.stringify(copy)};
  var ids=null,sent=false,$=function(id){return document.getElementById(id)};
  function show(id){['s-start','s-wait','s-done','s-fail'].forEach(function(s){$(s).hidden=s!==id})}
  function fail(k){$('why').textContent=COPY[k]||COPY.meta;show('s-fail')}
  window.addEventListener('message',function(e){
    if(!/^https:\\/\\/([a-z0-9-]+\\.)*facebook\\.com$/.test(e.origin))return;
    try{var d=typeof e.data==='string'?JSON.parse(e.data):e.data;
      if(d&&d.type==='WA_EMBEDDED_SIGNUP'){
        if(/^FINISH/.test(d.event||'')&&d.data)ids={wabaId:String(d.data.waba_id||''),phoneNumberId:String(d.data.phone_number_id||'')};
        else if(d.event==='CANCEL'&&!sent)fail('cancelled');
      }}catch(_){}
  });
  function finish(code,tries){
    if(!ids||!ids.wabaId||!ids.phoneNumberId){if(tries>0)return setTimeout(function(){finish(code,tries-1)},300);return fail('meta')}
    sent=true;
    fetch('/api/whatsapp/connect/finish',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({t:T,code:code,wabaId:ids.wabaId,phoneNumberId:ids.phoneNumberId})})
      .then(function(r){return r.json().then(function(b){return{ok:r.ok,b:b}})})
      .then(function(x){if(x.ok)show('s-done');else fail(x.b&&x.b.error)})
      .catch(function(){fail('meta')});
  }
  window.fbAsyncInit=function(){
    FB.init({appId:APP,autoLogAppEvents:false,xfbml:false,version:VER});
    $('go').disabled=false;
  };
  $('go').addEventListener('click',function(){
    ids=null;sent=false;
    FB.login(function(res){
      var code=res&&res.authResponse&&res.authResponse.code;
      if(!code)return fail('cancelled');
      show('s-wait');finish(code,10);
    },{config_id:CFG,response_type:'code',override_default_response_type:true,extras:{setup:{},featureType:'whatsapp_business_app_onboarding',sessionInfoVersion:'3'}});
  });
  $('again').addEventListener('click',function(){location.reload()});
})();
</script>
<script async defer crossorigin="anonymous" src="https://connect.facebook.net/en_US/sdk.js" nonce="${i.nonce}"></script>
</main></body></html>`;
}

/** The page's own policy: its inline script and style by nonce, Meta's script, Meta's frames, and Tovira's API. */
export function windowCsp(nonce: string): string {
  return [
    `default-src 'none'`, `script-src 'nonce-${nonce}' https://connect.facebook.net`, `style-src 'nonce-${nonce}'`,
    `connect-src 'self' https://www.facebook.com https://graph.facebook.com https://connect.facebook.net`, `frame-src https://www.facebook.com https://web.facebook.com https://business.facebook.com`,
    `img-src 'self' data: https://www.facebook.com`, `form-action 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`,
  ].join('; ');
}
