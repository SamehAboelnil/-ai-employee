import { ChatPanel } from "@/components/ChatPanel";

const DEMO_OFFICE_ID =
  process.env.NEXT_PUBLIC_DEMO_OFFICE_ID ??
  "11111111-1111-4111-8111-111111111111";
const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:3001";

export default function HomePage() {
  return (
    <main className="shell">
      <header className="brand">
        <p className="eyebrow">Foundation M0</p>
        <h1>AI Employee</h1>
        <p className="lede">
          Thin portal chat with cite-or-refuse grounding. Foundation scope only.
        </p>
      </header>
      <ChatPanel officeId={DEMO_OFFICE_ID} apiBase={API_BASE} />
    </main>
  );
}
