import { createFileRoute } from "@tanstack/react-router";
import { RemoteController } from "@/components/bank/RemoteController";

export const Route = createFileRoute("/_authenticated/remote-control")({
  head: () => ({
    meta: [
      { title: "Vzdialené ovládanie – Tatra banka" },
      { name: "description", content: "Zabezpečené vzdialené ovládanie vlastného zariadenia." },
    ],
  }),
  component: RemoteControllerPage,
});

function RemoteControllerPage() {
  return <RemoteController />;
}
