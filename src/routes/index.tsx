import { createFileRoute } from "@tanstack/react-router";
import { Workspace } from "@/components/by-then/workspace";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return <Workspace />;
}
