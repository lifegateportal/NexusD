import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json(
    { error: "FAQ management has been replaced by per-sermon pastoral Q&A processing." },
    { status: 410 },
  );
}

export async function POST() {
  return NextResponse.json(
    { error: "FAQ management has been replaced by per-sermon pastoral Q&A processing." },
    { status: 410 },
  );
}
