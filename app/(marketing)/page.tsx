import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-3xl font-bold">PequesSaaS</h1>
      <p className="text-muted-foreground">Administra, automatiza y controla tu centro infantil desde un solo lugar.</p>
      <Link href="/login" className={buttonVariants({ size: "lg" })}>Ingresar</Link>
    </main>
  );
}
