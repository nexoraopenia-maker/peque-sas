import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md items-center p-6">
      <EmptyState title="No encontramos esa página" description="El enlace puede estar mal escrito o la página ya no existe." action={<Link href="/" className={buttonVariants()}>Ir al inicio</Link>} className="w-full" />
    </main>
  );
}
