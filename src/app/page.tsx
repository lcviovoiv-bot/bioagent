import { PhoneShell } from "@/components/mini/PhoneShell";
import { ChatView } from "@/components/chat/ChatView";

export default function ChatPage() {
  return (
    <PhoneShell title="科析客服" fill>
      <ChatView />
    </PhoneShell>
  );
}
