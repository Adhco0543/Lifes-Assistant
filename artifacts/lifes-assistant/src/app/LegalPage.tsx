import { LegalLinks } from "../components/PrivacyControls";

const owner = "Whiskey Bent and Hell Bound LLC (WBHB)";
const contact = "adh@wbhb666.com";
export default function LegalPage({ kind }: { kind: "privacy" | "terms" }) {
  return <main className="legal-page viewport-scroll">
    <a href={import.meta.env.BASE_URL}>← Life’s Assistant</a>
    <h1>{kind === "privacy" ? "Privacy policy" : "Terms of use"}</h1>
    <p className="draft"><strong>Draft for owner review before public release.</strong> Operator: {owner}. Contact: <a href={`mailto:${contact}`}>{contact}</a>. Independent legal review is recommended before public release.</p>
    {kind === "privacy" ? <>
      <h2>What we store</h2>
      <p>Your profile, conversations, tasks, notes, projects, people, quotes, email drafts, memory, Radar items, settings, action receipts and usage counts are stored in this app’s own PostgreSQL database on Replit. Your account is separated from other accounts using your verified sign-in identity.</p>
      <h2>Sign-in and AI</h2>
      <p>Sign-in is provided through Replit-managed app sign-in. Password handling and account verification are handled by that service, not by this app’s document store. When you ask the assistant for help, relevant messages, selected saved context and attachments are processed through Replit’s AI service and its model providers. AI output can be wrong. This is not end-to-end encrypted messaging.</p>
      <p>Token counts and operational request identifiers may be logged to manage reliability and usage. We do not intentionally put message content in usage logs. We do not sell your personal data.</p>
      <h2>Optional connections and external actions</h2>
      <p>Google connections can access the Gmail, Calendar, Drive or Photos features for which you explicitly grant permission. GitHub connections can access repository and account information allowed by the granted scopes. The connection screen and provider’s consent screen describe the requested access. Connection tokens are encrypted in the database. An unconfigured connection is not live.</p>
      <p>The assistant may prepare drafts and plans. Sending email or taking other external actions requires your approval. Disconnecting stops future access using the stored connection; it does not automatically delete information already imported. Deleting this app account does not delete your Google or GitHub data.</p>
      <h2>Situations, lookups, inventory and household</h2>
      <p>Plans for something that came up, sourced lookups, inventory counts, routines, meal plans and email drafts are stored in your account like other workspace records. Lookups send your question and place to a search provider and keep only the quoted passages, links and dates that were returned. Bella prepares email drafts only; handing a draft to your mail app, share sheet or clipboard is recorded, but Bella cannot see or confirm whether you sent it.</p>
      <h2>Your controls</h2>
      <p>In Memory you can pause recall, view, edit and forget saved memory. Long-term memory is saved only with your consent. Settings → Privacy lets you download your saved account data and permanently delete your app data and sign-in account. Downloaded connection bundles stay encrypted; passwords and session credentials are not exported.</p>
      <p>A failed account-removal attempt blocks further workspace writes and can be retried. A completed removal retains only an irreversible account hash and removal date, without your raw account ID or content, to prevent stale sessions or background requests from restoring removed data.</p>
      <h2>Device storage, offline use and retention</h2>
      <p>This browser stores sign-in state, account-scoped preferences and temporary unsent drafts. The installable app caches its public shell and static files, never private API responses. Nothing is queued or sent automatically while offline. Reconnect and choose Send yourself.</p>
      <p>Saved data remains until you delete it or your account. Backups may retain earlier versions until the database provider’s retention period expires. Recovering a backup may require the owner to reapply deletion requests. Sign out on shared devices and keep exported files private.</p>
      <h2>Questions</h2><p>Contact {contact} about access, correction or deletion requests. Review of this policy and provider retention terms is recommended before release.</p>
    </> : <>
      <h2>The service</h2><p>Life’s Assistant helps you organize personal and business work. The service is operated by {owner}. These terms apply when you use it. Review of these draft terms is recommended before public release.</p>
      <h2>Your account and content</h2><p>Use an account you are authorized to use, protect your sign-in, and only submit content you have permission to process. You retain your rights in your content. Processing it is necessary to provide the features you request. Do not use the service for unlawful activity, abuse, unauthorized access or harm to others.</p>
      <h2>Review AI output and approvals</h2><p>AI output may be incomplete, outdated or incorrect. Check important facts and drafts yourself. The assistant is not a substitute for qualified medical, legal, financial, tax or safety advice. Do not rely on it for emergencies. External actions require your approval; review the recipient, scope and content before approving. Action receipts record outcomes and do not guarantee a third party’s continued availability.</p>
      <h2>Lookups, plans and drafts</h2><p>Lookups show quoted source passages with the source date and the time Bella checked. A source changing does not prove that a law or rule changed. Situation plans, inventory reorder lists and supplier drafts never place orders, make payments or send messages; you act on them yourself. Reminders and routine resets run while the app is open; background delivery is not promised.</p>
      <h2>Connections and availability</h2><p>Optional providers have their own terms, permissions and availability. A disconnected or unconfigured integration cannot perform live actions. Usage limits protect the service, and features may be temporarily unavailable. No uninterrupted availability or error-free output is promised.</p>
      <h2>Leaving and deleting data</h2><p>You can download your saved account data or delete your account in Settings → Privacy. Deletion is permanent in the app; backups may retain previous versions for their retention period. Removing the account does not remove content from third-party accounts. See the privacy policy for details.</p>
      <h2>Responsibility and contact</h2><p>Nothing in these terms removes rights or obligations that applicable law does not allow us to exclude. Appropriate legal review is recommended for the intended countries and audience before public release. Questions: {contact}.</p>
    </>}
    <LegalLinks />
    <a href={`${import.meta.env.BASE_URL}demo`}>Explore the isolated demo</a>
    <style jsx>{`
      .legal-page { box-sizing: border-box; max-width: 850px; margin: auto; padding: 36px 24px max(80px, env(safe-area-inset-bottom)); color: #eee; overflow-wrap: anywhere; }
      h1 { font-size: clamp(28px,6vw,42px); } h2 { margin-top: 30px; font-size: 21px; }
      p { line-height: 1.75; color: #ccc; } a { display: inline-flex; align-items: center; min-height: 44px; color: #d9c9ff; }
      .draft { padding: 16px; border: 1px solid #ad9671; border-radius: 12px; background: #332f29; color: #f1dfbd; }
    `}</style>
  </main>;
}
