import { ShipmentBoard } from "../shipping/ShipmentBoard";

export default async function ImportPage({ searchParams }: { searchParams: Promise<{ tab?: string; mode?: string }> }) {
  return <ShipmentBoard direction="IMPORT" searchParams={await searchParams} />;
}
