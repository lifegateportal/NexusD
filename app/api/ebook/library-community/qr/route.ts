import { NextRequest, NextResponse } from "next/server";
import { env } from "@/lib/env";
import { CommunityImageValidationError, uploadLibrarySupportQr } from "@/lib/library-community-store";

export const runtime = "nodejs";
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024 + 64 * 1024;

function authConfigured(): boolean {
  return Boolean(env.AUTH_PASSWORD && env.AUTH_COOKIE_SECRET);
}

export async function POST(request: NextRequest) {
  if (!authConfigured()) return NextResponse.json({ error: "Configure Director authentication before uploading a support QR code." }, { status: 503 });
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ error: "Support QR images must be 5 MB or smaller." }, { status: 413 });
  }
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid support QR image upload." }, { status: 400 });
  }
  if ([...formData.keys()].length !== 1 || !(formData.get("qrImage") instanceof File)) {
    return NextResponse.json({ error: "Choose one image to upload as the support QR code." }, { status: 400 });
  }
  try {
    return NextResponse.json(await uploadLibrarySupportQr(formData.get("qrImage") as File));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not upload the support QR code." },
      { status: error instanceof CommunityImageValidationError ? 400 : 500 },
    );
  }
}