import { ShipmentBoard } from "../shipping/ShipmentBoard";

export default async function ExportPage({ searchParams }: { searchParams: Promise<{ tab?: string; mode?: string }> }) {
  return <ShipmentBoard direction="EXPORT" searchParams={await searchParams} />;
}
