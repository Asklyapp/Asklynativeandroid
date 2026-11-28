// livemoderation.js
// Live input validation for the "Ask Anything" modal.
// Checks for URLs, banned words, and special characters before posting.

function initLiveModeration() {
  const qTextarea = document.getElementById('modalQuestionInput');
  const qSubmitBtn = document.getElementById('submitAskBtn');
  const askWordCount = document.getElementById('askWordCount');
  
  if (!qTextarea || !qSubmitBtn) return;
  
  // Create and inject the warning element below the textarea
  const qWarning = document.createElement('div');
  qWarning.id = 'qModerationWarning';
  qWarning.style.cssText = 'display:none;font-size:13px;color:#f87171;background:rgba(248,113,113,0.1);border:1px solid rgba(248,113,113,0.25);border-radius:10px;padding:8px 12px;margin-top:8px;font-weight:500;';
  qTextarea.parentNode.insertBefore(qWarning, qTextarea.nextSibling);
  
  // Expose reset so script.js can call it on close and after submit
  window.resetModerationUI = function() {
    window.qLocked = false;
    qSubmitBtn.disabled = false;
    qSubmitBtn.style.opacity = '0.70';
    qSubmitBtn.style.background = '';
    qSubmitBtn.style.border = '';
    qSubmitBtn.style.pointerEvents = 'auto';
    qTextarea.style.opacity = '1';
    qWarning.style.display = 'none';
    if (askWordCount) askWordCount.textContent = '0';
    const licon = document.getElementById('licon');
    if (licon) licon.innerHTML = '✓';
  };
  
  window.qLocked = false;
  
  function qValidate() {
    
    const val = qTextarea.value;
    const withoutEmoji = val.replace(/(\p{Emoji_Presentation}|\p{Extended_Pictographic})/gu, '');
    const hasLink = /https?:\/\/|ftp:\/\/|www\.|\.com|\.net|\.org|\.io|\.co|\.uk|\.us|\.ca|\.au|\.de|\.fr|\.it|\.es|\.ru|\.cn|\.jp|\.br|\.mx|\.in|\.za|\.zo|\.nz|\.ie|\.nl|\.se|\.no|\.dk|\.fi|\.pl|\.pt|\.gr|\.tr|\.ae|\.sa|\.ng|\.ke|\.gh|\.tz|\.ug|\.zw|\.bw|\.na|\.mz|\.ao|\.cm|\.sn|\.ci|\.ly|\.gg|\.me|\.tv|\.ai|\.app|\.dev|\.xyz|\.info|\.biz|\.edu|\.gov|\.mil|\.int|\.mobi|\.name|\.pro|\.tel|\.travel|\.club|\.shop|\.store|\.online|\.site|\.web|\.tech|\.live|\.news|\.media|\.social|\.link|\.click|\.page|\.blog|\.wiki/i.test(val);

    
    const inappropriateWords = /\b(nigger|nigga|nigg4|n1gger|n!gger|nygga|nignog|coon|porchmonkey|porch monkey|enny double g|the n word|faggot|fag|f4g|f@g|f4ggot|f@ggot|fa66ot|f4ggotry|retard|r3tard|ret@rd|downsy|sped|cunt|cnt|cuunt|k\*nt|kunt|slut|slvt|slvtty|whore|wh0re|whor3|kike|k1ke|kyk3|spic|sp1c|chink|ch1nk|wetback|wetb4ck|tranny|tr4nny|trann1e|dyke|dyk3|dykeee|paki|p4ki|towelhead|t0welhead|raghead|r4ghead|cracker|cr4cker|honky|h0nky|gook|g00k|zipperhead|z1pperhead|bitch|b1tch|b!tch|biatch|btch|hoe|h03|hoeee|dick|d1ck|d!ck|dicc|cock|c0ck|c\*ck|cawk|schlong|pp|meat stick|pussy|p\*ssy|pvssy|pusssy|coochie|cooch|vajayjay|vijay|asshole|@sshole|a55hole|a\$\$hole|bootyhole@ss|a55|a5s|sex|s3x|seggs|seggsy|s\*x|anal|cum|cvm|jizz|j1zz|cumshot|blowjob|blowie|handjob|rimjob|bj|hj|porn|pr0n|p0rn|corn|spicy corn|nude|n00d|nudes|n00dz|thirst trap|onlyfans|rape|r@pe|grape|gr@pe|graped|ped0|p3do|map|kys|unalive|sewer slide|thotty|thot|th0t|skank|sk8nk|twat|tw4t|twat waffle|douchecanoe|bastard|bast@rd|bih|dumazz|fugly|bop|huzz|chuzz|dih|sob|mf|motherfucker|m0therfvcker|mthrfckr|shit|sh1t|sh!t|sht|bullshit|horseshit|boob|boobs|titsboner|sugar baby|sugar daddy|accountantfelch|queef|fisting|creampie|gangbang|threesome|orgy|milf|dilf|dildo|vibrator|butt plug|sex toy|onlyfans|findom|simp|cuckold|cuck|incel|neckbeard|manwhore|gigolo|escort|hooker|prostitute|pimp|john|trick|smash|hit it|pipe|stroke|raw dog|raw dogging|breed|breeder|breeding|skimp|skimpy|thirst|thirsting|coomer|gooner|goon|edging|nofap|fap|fapping|jerk off|jerking off|jack off|jacking off|wank|wanking|wanker|tosser|prick|knob|bellend|numpty|minge|fanny|shag|snog|bonk|romp|randy|horny|aroused|erection|hard on|wet dream|morning wood|blue balls|teabag|teabagging|snowball|felching|pegging|strap on|dominatrix|submissive|dominant|bdsm|bondage|kink|kinky|fetish|foot fetish|furry|hentai|loli|shota|cp|child porn|csam|grooming|predator|nonce|pedo|kiddie|jailbait|barely legal )\b/i.test(val); 

    
    const sexualFuck = /\b(fuck\s*(me|you|her|him|them|us|off|that|this|my|your|his|her)|get\s*fucked|fucked?\s*(hard|good|up|deep)|fucking\s*(me|you|her|him|hot|sexy))\b/i.test(val);
    
    const hasBadChar = hasLink || inappropriateWords || sexualFuck || /[^a-zA-Z0-9\s.,!?''\u2018\u2019"`:.;()\-@#&%$*+=\[\]\/\\]/.test(withoutEmoji);

    
    const words = val.trim() === '' ? [] : val.trim().split(/\s+/).filter(w => w.length > 0);
    const wordCount = words.length;
    const tooManyWords = wordCount > 250;
    const tooFewWords = wordCount < 3;
    
    const licon = document.getElementById('licon');
    
    // Update word count display
    if (askWordCount) {
      askWordCount.textContent = wordCount;
    }
    
    if (hasBadChar) {
      window.qLocked = true;
      qTextarea.style.opacity = '0.70';
      qSubmitBtn.disabled = true;
      if (hasLink) {
        triggerTripleHaptic();
        qWarning.textContent = 'No links allowed.';
      } else if (inappropriateWords || sexualFuck) {
        qWarning.textContent = '⚠️ This could get your account banned. Are you sure?';
      } else {
        qWarning.textContent = 'No special characters allowed.';
      }
      qWarning.style.display = 'block';
      qSubmitBtn.style.border = '2px solid red';
      qSubmitBtn.style.background = '';
      triggerRapidHaptic();
      if (licon) licon.innerHTML = '😨';
      qSubmitBtn.style.pointerEvents = 'none';
    } else if (tooFewWords || tooManyWords) {
      window.qLocked = false;
      qSubmitBtn.disabled = true;
      qSubmitBtn.style.background = '';
      qSubmitBtn.style.border = '';
      qTextarea.style.opacity = '1';
      qWarning.style.display = 'none';
      qSubmitBtn.style.opacity = '0.50';
      qSubmitBtn.style.pointerEvents = 'none';
      if (licon) licon.innerHTML = '✓';
    } else {
      window.qLocked = false;
      qSubmitBtn.disabled = false;
      qSubmitBtn.style.background = 'rgba(52, 199, 89, 0.9)';
      qSubmitBtn.style.border = '';
      qTextarea.style.opacity = '1';
      qWarning.style.display = 'none';
      qSubmitBtn.style.opacity = '1';
      qSubmitBtn.style.pointerEvents = 'auto';
      if (licon) licon.innerHTML = '✓' ;
    }
  }
  
  qTextarea.addEventListener('keydown', (e) => {
    if (!window.qLocked) return;
    const allowed = ['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Shift', 'Control', 'Meta', 'Alt', 'Tab'];
    if (!allowed.includes(e.key)) e.preventDefault();
  });
  
  qTextarea.addEventListener('input', qValidate);
  
  // Start with button dimmed (no text yet)
  qSubmitBtn.style.opacity = '0.70';
}

initLiveModeration();
