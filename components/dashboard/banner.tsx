import { Alert } from "@/components/ui/alert";

export function ErrorBanner({ message }: { message?: string }) {
  if (!message) return null;
  return <Alert tone="danger">{message.slice(0, 200)}</Alert>;
}

export function OkBanner({ message }: { message?: string }) {
  if (!message) return null;
  return <Alert tone="success">{message.slice(0, 200)}</Alert>;
}
