// --- TERMS & PRIVACY: VERSION CONTROL ---
// Bump TERMS_VERSION whenever the text below changes. Everyone will be asked to accept again.
const TERMS_VERSION = "5.0.0_2026_10_13";

function checkTermsAgreement() {
    let accepted = null;
    try { accepted = localStorage.getItem('accepted_terms_' + TERMS_VERSION); } catch (e) {}
    if (!accepted) renderTermsModal(TERMS_VERSION);
}

function renderTermsModal(versionKey) {
    if (document.getElementById('askly-terms')) return;

    const css = `
    #askly-terms{position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:0;border:0;
        z-index:2147483647;background:#000;color:#ededed;display:flex;flex-direction:column;
        font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,Helvetica,Arial,sans-serif;
        --bg:#0d0d0d;--sheet:#161616;--fg:#ededed;--mut:#9b9b9b;--line:#2b2b2b;--btn:#ffffff;--btn-fg:#0d0d0d;--btn-off:#2b2b2b;--btn-off-fg:#8a8a8a}
    #askly-terms.tp-light{background:#fff;color:#161616;--bg:#fff;--sheet:#fff;--fg:#161616;--mut:#666;--line:#e3e3e3;--btn:#111;--btn-fg:#fff;--btn-off:#e6e6e6;--btn-off-fg:#8a8a8a}
    #askly-terms::backdrop{background:#000}
    #askly-terms:not([open]){display:none}
    #askly-terms *{box-sizing:border-box}
    #askly-terms .tp-wrap{display:flex;flex-direction:column;width:100%;height:100%;max-width:680px;margin:0 auto;background:var(--sheet)}
    #askly-terms .tp-head{padding:calc(14px + env(safe-area-inset-top,0px)) 20px 0;border-bottom:1px solid var(--line);background:var(--sheet)}
    #askly-terms .tp-title{margin:0;font-size:20px;font-weight:700;letter-spacing:-.01em}
    #askly-terms .tp-date{margin:2px 0 10px;font-size:12px;color:var(--mut)}
    #askly-terms .tp-tabs{display:flex;gap:18px;overflow-x:auto;scrollbar-width:none}
    #askly-terms .tp-tabs::-webkit-scrollbar{display:none}
    #askly-terms .tp-tab{flex:none;background:none;border:0;border-bottom:2px solid transparent;color:var(--mut);font-size:14px;font-weight:600;line-height:1;font-family:inherit;padding:8px 0 10px;cursor:pointer}
    #askly-terms .tp-tab.on{color:var(--fg);border-bottom-color:var(--fg)}
    #askly-terms .tp-body{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:6px 20px 24px;overscroll-behavior:contain}
    #askly-terms h2{font-size:19px;margin:28px 0 4px;padding-top:18px;border-top:1px solid var(--line)}
    #askly-terms h2:first-child{border-top:0;padding-top:6px;margin-top:10px}
    #askly-terms h3{font-size:15px;margin:20px 0 4px}
    #askly-terms p,#askly-terms li{font-size:14px;line-height:1.6;color:var(--fg);opacity:.88}
    #askly-terms ul{padding-left:20px;margin:6px 0}
    #askly-terms a{color:inherit;text-decoration:underline}
    #askly-terms .tp-scroll{overflow-x:auto}
    #askly-terms table{border-collapse:collapse;width:100%;margin:10px 0;font-size:13px}
    #askly-terms th,#askly-terms td{border:1px solid var(--line);padding:7px 9px;text-align:left;vertical-align:top;color:var(--fg)}
    #askly-terms th{background:rgba(127,127,127,.12)}
    #askly-terms .tp-foot{padding:12px 20px calc(12px + env(safe-area-inset-bottom,0px));border-top:1px solid var(--line);background:var(--sheet)}
    #askly-terms .tp-hint{margin:0 0 8px;font-size:12px;color:var(--mut);text-align:center}
    #askly-terms .tp-agree{width:100%;border:0;border-radius:10px;padding:15px 20px;font-size:16px;font-weight:700;line-height:1;font-family:inherit;cursor:pointer;background:var(--btn);color:var(--btn-fg)}
    #askly-terms .tp-agree:disabled{background:var(--btn-off);color:var(--btn-off-fg);cursor:not-allowed}
    #askly-terms button:focus-visible{outline:2px solid currentColor;outline-offset:2px}
    `;

    const styleEl = document.createElement('style');
    styleEl.id = 'askly-terms-style';
    styleEl.textContent = css;
    document.head.appendChild(styleEl);

    const dlg = document.createElement('dialog');
    dlg.id = 'askly-terms';
    dlg.setAttribute('aria-label', 'Terms of Service and Privacy Policy');

    let theme = 'auto';
    try { theme = localStorage.getItem('askly-theme') || 'auto'; } catch (e) {}
    const light = theme === 'light' || (theme !== 'dark' && window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches);
    if (light) dlg.classList.add('tp-light');

    dlg.innerHTML = `
        <div class="tp-wrap">
            <div class="tp-head">
                <h1 class="tp-title">Terms &amp; Privacy</h1>
                <p class="tp-date">Last updated: October 13, 2026</p>
                <div class="tp-tabs" role="tablist">
                    <button class="tp-tab on" data-target="tp-terms">Terms</button>
                    <button class="tp-tab" data-target="tp-privacy">Privacy</button>
                    <button class="tp-tab" data-target="tp-storage">Storage</button>
                    <button class="tp-tab" data-target="tp-deletion">Deletion</button>
                </div>
            </div>
            <div class="tp-body" id="tp-body">
<h2 id="tp-privacy">1. Privacy Policy</h2>
<p><strong>Effective date:</strong> October 13, 2026<br><strong>Operator:</strong> Askly ("we," "us")<br><strong>Contact:</strong> <a href="mailto:askly@ik.me">askly@ik.me</a></p>
<p>Askly is a social app where people ask questions, get answers, chat, and make friends. This policy explains what we collect, why, who we share it with, and the choices you have. By creating an account you agree to this policy.</p>

<h3>1.1 Who can use Askly</h3>
<p>Askly is for people <strong>13 and older</strong>. We ask for your birth date at sign-up and do not allow you to change it later. If you are under 13, do not create an account. If we learn that a child under 13 has an account, we will delete it and its data. If you are a parent or guardian and believe your child is under 13 and using Askly, contact us at <a href="mailto:askly@ik.me">askly@ik.me</a>. Where the law sets a higher minimum age for consent to data processing (for example, 16 in parts of the EU), you must meet that age or have a parent's permission.</p>

<h3>1.2 Information we collect</h3>
<p><strong>Information you give us</strong></p>
<ul>
<li><strong>Account details:</strong> username, password, display name, and an access code (invitation code) used to join. We do not ask for your email address or phone number. Internally your account uses a placeholder address based on your username.</li>
<li><strong>Profile details:</strong> birth date and age, country, gender, up to 5 chosen interests/topics, bio, profile photo, optional gallery photos (up to 10), and profile styling choices.</li>
<li><strong>Content you create:</strong> questions, answers, chat and group-thread messages, replies, reactions, photos you send, voice messages (and a text transcript of them), and stories.</li>
<li><strong>Voice calls:</strong> if you use voice chat, audio goes directly between you and the other person using WebRTC. We do not record calls. We store only the temporary signaling information needed to connect them.</li>
<li><strong>Support requests:</strong> anything you send through Contact Support (ban appeals, bug reports, other messages).</li>
<li><strong>Reports and blocks:</strong> when you report a conversation or block a user, we record it.</li>
</ul>
<p><strong>Information created by using the app</strong></p>
<ul>
<li><strong>Activity:</strong> friend requests and friendships, who you chat with, read/unread status, typing indicators, last-online time, streaks, coins (a virtual in-app score), stars/likes, and community-guideline violations.</li>
<li><strong>Device and technical data:</strong> your time zone, a device-level list of recent usernames used to enforce the 2-accounts-per-device limit, push-notification tokens (if you enable notifications), and standard connection data such as IP address that our hosting providers process to deliver the service and prevent abuse.</li>
</ul>
<p><strong>Recovery key.</strong> At sign-up we generate a recovery key for you. We store only a <strong>hashed</strong> (scrambled) version, so we cannot read or recover it for you. If you lose it, we cannot reset your password.</p>

<h3>1.3 How we use information</h3>
<ul>
<li>To create and run your account and show your profile and content to other users as described below</li>
<li>To match you with people and questions (including by age group, country, and interests)</li>
<li>To deliver messages, calls, photos, voice messages, and notifications</li>
<li>To moderate content and enforce our rules, including automated checks of text and photos</li>
<li>To prevent spam, fraud, ban evasion, and abuse</li>
<li>To answer support requests</li>
<li>To fix bugs and improve the app</li>
<li>To comply with the law and protect users and the public</li>
</ul>
<p>We do <strong>not</strong> sell your personal information. We do not use advertising trackers or third-party analytics in the app.</p>

<h3>1.4 What other users can see</h3>
<ul>
<li>Your display name, username, profile photo, bio, gallery, streak, stars, and posts are visible to other users.</li>
<li><strong>Age, country, and gender</strong> can be hidden from other users using the Privacy toggles in Settings. When you hide a field, it is moved to a protected store that only your account can unlock. Hidden does not mean deleted: we and our service providers can still access it for safety and legal reasons.</li>
<li>Questions and messages you send are seen by the people who receive or join them. Anyone you chat with can screenshot or save what you send. We cannot control that.</li>
</ul>

<h3>1.5 Service providers we share data with</h3>
<p>We use these providers to run Askly. They process data only on our behalf:</p>
<div class="tp-scroll"><table>
<tr><th>Provider</th><th>Purpose</th></tr>
<tr><td>Supabase</td><td>Database, authentication, and file storage</td></tr>
<tr><td>Cloudflare (Turnstile and Workers)</td><td>Bot protection at sign-in; handling question and file uploads</td></tr>
<tr><td>Oracle Cloud Infrastructure (Johannesburg, South Africa region)</td><td>Storage of photos and media</td></tr>
<tr><td>Cloudinary</td><td>Storage and delivery of stories media</td></tr>
<tr><td>OpenAI</td><td>Automated moderation of text and photos</td></tr>
<tr><td>Google (STUN server)</td><td>Helps your device connect voice calls; it sees your IP address</td></tr>
<tr><td>Push services (Apple, Google, Mozilla, or Microsoft, depending on your device)</td><td>Delivering push notifications</td></tr>
</table></div>
<p>Because some providers are located outside your country, your information may be transferred to and stored in other countries, including the United States and South Africa.</p>
<p>We may also disclose information (a) to law enforcement or other authorities when we believe in good faith that the law requires it or that it is necessary to protect someone from serious harm, including child safety and threats of violence, (b) to enforce our Terms, and (c) in a merger, sale, or similar business transaction.</p>

<h3>1.6 Automated moderation</h3>
<p>We use automated tools, including a third-party AI moderation service, to check text and photos. Content may be blocked, removed, or reverted, and repeated violations can lead to a temporary or permanent ban. If you think we got it wrong, use Contact Support and choose <strong>Ban Appeal</strong>.</p>

<h3>1.7 How long we keep data</h3>
<ul>
<li>Account and profile data: as long as your account exists.</li>
<li>Question photos expire automatically after a set period.</li>
<li>Stories expire after their expiry time.</li>
<li>Messages and media: until you or the other participant delete them, or until we delete your account.</li>
<li>Support tickets, reports, and violation records: kept as long as needed for safety, fraud prevention, and legal reasons.</li>
<li>When we delete an account we remove or anonymize its personal data within 30 days, except what we must keep by law or to prevent ban evasion. Backups may take up to 90 days to cycle out.</li>
</ul>

<h3>1.8 Your choices and rights</h3>
<ul>
<li><strong>Edit</strong> your name, username, country, gender, bio, and photos in Settings. Birth date cannot be edited in the app; contact support if it is wrong.</li>
<li><strong>Hide</strong> age, country, and gender in Settings &gt; Privacy.</li>
<li><strong>Block or report</strong> anyone from their profile or a conversation.</li>
<li><strong>Notifications:</strong> turn push notifications on or off in your device or browser settings.</li>
<li><strong>Access, correct, or delete your data:</strong> see Section 4. Depending on where you live (for example California, the EU/UK, or other regions), you may also have the right to access, port, correct, delete, or restrict use of your data, to object to processing, and to complain to your local data protection authority. We will not discriminate against you for using these rights.</li>
</ul>

<h3>1.9 Security</h3>
<p>We use access controls, row-level database security, hashed recovery keys, and encrypted connections (HTTPS). No system is perfectly secure. Keep your password and recovery key private. <strong>We cannot recover a lost recovery key.</strong></p>

<h3>1.10 Safety resources</h3>
<p>Askly is not a crisis service. If you or someone you know is in danger or thinking about self-harm, call or text <strong>988</strong> (US) or visit <a href="https://988lifeline.org" target="_blank" rel="noopener noreferrer"><strong>988lifeline.org</strong></a>, or contact your local emergency services.</p>

<h3>1.11 Changes and contact</h3>
<p>We may update this policy. If we make a significant change, we will tell you in the app before it takes effect. The date at the top shows the latest version. Questions: <a href="mailto:askly@ik.me">askly@ik.me</a> or Settings &gt; Contact Support.</p>

<h2 id="tp-terms">2. Terms of Service</h2>
<p><strong>Effective date:</strong> October 13, 2026</p>
<p>These Terms are a contract between you and Askly ("Askly," "we"). By creating an account or using Askly you agree to them and to our Privacy Policy. If you do not agree, do not use Askly.</p>

<h3>2.1 Eligibility and accounts</h3>
<ul>
<li>You must be <strong>at least 13</strong> (or older where local law requires) and give an accurate birth date. If you are under the age of majority where you live, you confirm a parent or guardian has agreed to these Terms.</li>
<li>Access currently requires an invitation/access code. Codes are issued in batches and may be limited or revoked.</li>
<li>You may have no more than <strong>2 accounts per device</strong>, and you may not create accounts to evade a ban or limit.</li>
<li>Keep your password and recovery key safe. You are responsible for activity on your account. Because we only store a hashed recovery key, <strong>we cannot reset your password if you lose it</strong>.</li>
<li>Your name, username, birth date, and similar fields may be locked or limited from editing.</li>
</ul>

<h3>2.2 Your content</h3>
<p>You keep ownership of the questions, messages, photos, voice messages, stories, and other content you post ("Your Content"). You give Askly a worldwide, non-exclusive, royalty-free license to host, store, display, reproduce, and distribute Your Content, and to make technical changes to it (like resizing or transcribing), only as needed to operate, secure, and improve Askly. This license ends when you delete the content or your account, except for copies other users have already received or that remain in backups for a limited time.</p>
<p>You promise that you have the right to post Your Content and that it does not break these Terms or anyone's rights.</p>

<h3>2.3 Rules of conduct</h3>
<p>You agree <strong>not</strong> to:</p>
<ul>
<li>Post or send anything illegal, hateful, harassing, threatening, or sexually explicit, or that shows graphic violence or encourages self-harm or eating disorders</li>
<li>Bully, stalk, impersonate, or target others, or share someone's private information</li>
<li>Engage in any sexual or inappropriate conduct involving minors. Askly has zero tolerance, and we report suspected child exploitation to the authorities. Adults must not seek private or romantic contact with minors.</li>
<li>Ask for or share personal details of minors, such as address, school, or phone number</li>
<li>Spam, advertise, scam, or run bots, scripts, or scraping tools</li>
<li>Try to break, probe, overload, or bypass the security, moderation, age, or account-limit systems</li>
<li>Post malware or links meant to harm devices</li>
<li>Use Askly for anything unlawful, or to evade a ban</li>
<li>Upload photos or voice recordings of other people without their permission</li>
</ul>
<p>Questions should follow in-app posting rules, such as English-only text and length limits.</p>

<h3>2.4 Moderation, reports, and bans</h3>
<p>We use automated tools and human review. We may remove content, restrict features, change a username or name that breaks the rules, suspend, or permanently ban accounts, with or without notice, especially for repeated violations. You can appeal a ban through Contact Support. We decide appeals in our discretion. We may report illegal activity to the authorities.</p>

<h3>2.5 Safety and meeting people</h3>
<p>People on Askly may not be who they say they are. Do not share personal information with strangers, and do not meet someone in person without a parent or trusted adult and in a public place. Use Block and Report if anyone makes you uncomfortable. Askly is not an emergency or crisis service.</p>
<p>You are responsible for who you choose to talk to, friend, and meet. We do not screen or verify users, and we are not responsible for what other users say or do, online or offline, or for any harm or loss from your interactions with them.</p>

<h3>2.6 Virtual items: coins, stars, and streaks</h3>
<p>Coins, stars, streaks, and similar features are free virtual items with <strong>no cash value</strong>. They cannot be sold, bought, or exchanged for money, and we may change, reset, or remove them at any time. Currently Askly does not charge for anything. If we add paid features later, we will publish a refund policy first.</p>

<h3>2.7 Notifications, voice and photos</h3>
<p>If you enable them, you consent to push notifications. Voice calls and voice messages use your microphone only with your permission. Photos you send may be checked by automated moderation.</p>

<h3>2.8 Our property</h3>
<p>Askly, its name, design, and software belong to us and our licensors. You may use the app only as allowed in these Terms. Do not copy, reverse engineer, or resell it.</p>

<h3>2.9 Copyright and takedowns</h3>
<p>If you think content on Askly infringes your copyright, email <a href="mailto:askly@ik.me">askly@ik.me</a> with a description of the work, where to find the content, your contact details, and a statement that you have a good-faith belief the use is unauthorized. We will review it and may remove the content and restrict repeat infringers.</p>

<h3>2.10 Service changes, beta, and availability</h3>
<p>Askly is a new product in an early release. It may have bugs, downtime, or data loss, and features can change or be removed. We do not promise the app will always be available or error-free.</p>

<h3>2.11 Disclaimers</h3>
<p>ASKLY IS PROVIDED "AS IS" AND "AS AVAILABLE." TO THE FULLEST EXTENT THE LAW ALLOWS, WE DISCLAIM ALL WARRANTIES, EXPRESS OR IMPLIED, INCLUDING MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, AND NON-INFRINGEMENT. We do not control and are not responsible for what users say or do, and answers on Askly are not professional (medical, legal, financial, or mental-health) advice.</p>

<h3>2.12 Limitation of liability</h3>
<p>TO THE FULLEST EXTENT THE LAW ALLOWS, ASKLY AND ITS OWNERS AND OPERATORS ARE NOT LIABLE FOR INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, OR PUNITIVE DAMAGES, OR FOR LOST DATA, PROFITS, OR GOODWILL, ARISING FROM YOUR USE OF THE APP. OUR TOTAL LIABILITY FOR ANY CLAIM IS LIMITED TO THE GREATER OF US$100 OR THE AMOUNT YOU PAID US IN THE PAST 12 MONTHS. Some places do not allow these limits, so they may not apply to you.</p>

<h3>2.13 Indemnity</h3>
<p>To the extent the law allows, you agree to defend and hold Askly harmless from claims and costs that come from Your Content or your breach of these Terms.</p>

<h3>2.14 Ending your account</h3>
<p>You can stop using Askly at any time and ask us to delete your account (Section 4). We may suspend or end your access for breaking these Terms or to protect the service or other users. Sections that by their nature should survive (content license for received copies, disclaimers, liability limits, disputes) will survive.</p>

<h3>2.15 Disputes and governing law</h3>
<p>These Terms are governed by the laws of the place where Askly's operator is based, without regard to conflict-of-law rules. Any dispute will be handled in the courts of that place, except where your local consumer law gives you the right to go to court where you live. Before filing a claim, please contact us at <a href="mailto:askly@ik.me">askly@ik.me</a> so we can try to resolve it informally.</p>

<h3>2.16 Changes and contact</h3>
<p>We may update these Terms. If a change is significant we will tell you in the app. Continuing to use Askly after a change means you accept it. Contact: <a href="mailto:askly@ik.me">askly@ik.me</a>.</p>

<h2 id="tp-storage">3. Cookies &amp; Local Storage Notice</h2>
<p><strong>Effective date:</strong> October 13, 2026</p>
<p>Askly is a web app. It does not use advertising or analytics cookies or trackers. It stores a small amount of information on your device so the app works:</p>
<div class="tp-scroll"><table>
<tr><th>What</th><th>Why</th></tr>
<tr><td>Login session and cached data (kept in your browser's private storage and a local database)</td><td>Keeps you signed in and lets chats and feeds load quickly</td></tr>
<tr><td>Theme setting (Dark, Light, Auto)</td><td>Remembers your appearance choice</td></tr>
<tr><td>Your account ID and a list of recent usernames on this device</td><td>App features and the 2-accounts-per-device limit</td></tr>
<tr><td>Temporary notification and background-state flags</td><td>Delivers notifications and refreshes properly</td></tr>
<tr><td>Bot-check data from Cloudflare Turnstile</td><td>Confirms you are not a bot when signing in, and may set its own security cookie</td></tr>
</table></div>
<p>These items are strictly necessary to provide the service you request, so Askly does not show a cookie consent banner. You can clear this data in your browser settings, but you will be signed out and some features may stop working. If we add analytics, advertising, or other non-essential storage, we will update this notice and ask for your consent first where the law requires it.</p>

<h2 id="tp-deletion">4. Data Deletion Requests</h2>
<p>You can ask us to delete your account and personal data at any time.</p>
<p><strong>How to ask:</strong> Open Settings &gt; Contact Support &gt; <strong>Other</strong>, and write "Delete my account" with your username. You can also email askly@ik.me from the contact address you gave us (if any). To protect your account we may ask you to confirm you own it. We cannot confirm ownership by recovery key alone, since we only keep a hash.</p>
<p><strong>What happens next:</strong> We confirm within 7 days and complete the deletion within 30 days. We delete or anonymize your profile, photos, stories, messages you sent (where technically possible), and push tokens. Messages other users already received may remain in their chats. We keep limited records (for example, a ban record) if needed to prevent abuse, meet legal duties, or resolve disputes.</p>
<p><strong>Parents and guardians:</strong> if your child is under 13, or you want a minor's data removed, email <a href="mailto:askly@ik.me">askly@ik.me</a> and we will act promptly.</p>

            </div>
            <div class="tp-foot">
                <p class="tp-hint" id="tp-hint">Scroll to the bottom to continue</p>
                <button class="tp-agree" id="accept-terms-btn" disabled>I Agree</button>
            </div>
        </div>
    `;

    document.body.appendChild(dlg);

    const bodyEl = dlg.querySelector('#tp-body');
    const btn = dlg.querySelector('#accept-terms-btn');
    const hint = dlg.querySelector('#tp-hint');

    // Show the Terms first: move that section to the top of the scroll area.
    const termsSec = bodyEl.querySelector('#tp-terms');
    if (termsSec) {
        const nodes = [termsSec];
        let n = termsSec.nextElementSibling;
        while (n && n.tagName !== 'H2') { nodes.push(n); n = n.nextElementSibling; }
        const first = bodyEl.firstElementChild;
        nodes.forEach(el => bodyEl.insertBefore(el, first));
    }

    // Tabs jump to a section.
    dlg.querySelectorAll('.tp-tab').forEach(tab => {
        tab.addEventListener('click', () => {
            const t = bodyEl.querySelector('#' + tab.dataset.target);
            if (t) bodyEl.scrollTo({ top: t.offsetTop - bodyEl.offsetTop - 4, behavior: 'smooth' });
        });
    });

    // Highlight the current section tab while scrolling; unlock the button at the bottom.
    const secIds = ['tp-terms', 'tp-privacy', 'tp-storage', 'tp-deletion'];
    function onScroll() {
        const y = bodyEl.scrollTop + 60;
        let cur = secIds[0];
        secIds.forEach(id => {
            const el = bodyEl.querySelector('#' + id);
            if (el && el.offsetTop - bodyEl.offsetTop <= y) cur = id;
        });
        dlg.querySelectorAll('.tp-tab').forEach(t => t.classList.toggle('on', t.dataset.target === cur));
        if (bodyEl.scrollTop + bodyEl.clientHeight >= bodyEl.scrollHeight - 24) unlock();
    }
    function unlock() {
        if (!btn.disabled) return;
        btn.disabled = false;
        hint.textContent = 'By tapping I Agree, you accept the Terms of Service and Privacy Policy.';
    }
    bodyEl.addEventListener('scroll', onScroll, { passive: true });

    // Cannot be dismissed with Escape or by clicking outside.
    dlg.addEventListener('cancel', e => e.preventDefault());
    dlg.addEventListener('keydown', e => { if (e.key === 'Escape') e.preventDefault(); });

    btn.addEventListener('click', function () {
        if (btn.disabled) return;
        try { localStorage.setItem('accepted_terms_' + versionKey, 'true'); } catch (e) {}
        if (dlg.close) { try { dlg.close(); } catch (e) {} }
        dlg.remove();
        styleEl.remove();
    });

    // showModal() puts the dialog in the browser's top layer: above everything, whatever any z-index says.
    if (typeof dlg.showModal === 'function') {
        dlg.showModal();
    } else {
        dlg.setAttribute('open', '');   // old browsers: fixed + max z-index fallback from the CSS above
    }
    setTimeout(onScroll, 50);
}

// Run check when app loads
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', checkTermsAgreement);
} else {
    checkTermsAgreement();
}
