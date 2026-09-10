import { PhoneShell } from "@/components/mini/PhoneShell";
import { ChatView } from "@/components/chat/ChatView";
import { CartButton } from "@/components/mini/CartButton";

export default function ChatPage() {
  return (
    <PhoneShell title="研域客服" fill extra={<CartButton />}>
      <ChatView />
    </PhoneShell>
  );
}
