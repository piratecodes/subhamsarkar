import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";

const MAX_MEDIA_BYTES = 20 * 1024 * 1024; // 20 MB cap

function getTrueRoot() {
  const cwd = process.cwd();
  if (cwd.endsWith(".next/standalone") || cwd.endsWith(".next/standalone/")) {
    return path.resolve(cwd, "../../");
  }
  return cwd;
}

const STORAGE_DIR =
  process.env.UPLOAD_DIR ||
  path.join(/*turbopackIgnore: true*/ getTrueRoot(), "storage", "uploads");

export async function GET(request, { params }) {
  try {
    const { slug = [] } = await params;
    const resolvedStorage = path.resolve(STORAGE_DIR);
    const resolvedPath = path.resolve(resolvedStorage, ...slug);

    // Prevent directory traversal outside storage root
    if (!resolvedPath.startsWith(resolvedStorage + path.sep)) {
      return new NextResponse("Unauthorized", { status: 401 });
    }

    if (!fs.existsSync(resolvedPath)) {
      return new NextResponse("File not found", { status: 404 });
    }

    // Resolve symlinks and verify target remains inside storage root
    const realStorage = await fs.promises.realpath(resolvedStorage);
    const realFile = await fs.promises.realpath(resolvedPath);
    if (!realFile.startsWith(realStorage + path.sep)) {
      return new NextResponse("Unauthorized", { status: 401 });
    }

    const stat = await fs.promises.stat(realFile);
    if (!stat.isFile()) {
      return new NextResponse("File not found", { status: 404 });
    }
    if (stat.size > MAX_MEDIA_BYTES) {
      return new NextResponse("Payload Too Large", { status: 413 });
    }

    const ext = path.extname(realFile).toLowerCase();
    let contentType = "application/octet-stream";
    if (ext === ".jpg" || ext === ".jpeg") contentType = "image/jpeg";
    else if (ext === ".png") contentType = "image/png";
    else if (ext === ".webp") contentType = "image/webp";
    else if (ext === ".gif") contentType = "image/gif";
    else if (ext === ".svg") contentType = "image/svg+xml";

    const buffer = await fs.promises.readFile(realFile);

    const headers = {
      "Content-Type": contentType,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=31536000, immutable",
    };

    // Sandbox SVG files so embedded scripts cannot run on the primary origin
    if (ext === ".svg") {
      headers["Content-Security-Policy"] = "sandbox";
      headers["Content-Disposition"] = `attachment; filename="${path.basename(realFile)}"`;
    }

    return new NextResponse(buffer, { headers });
  } catch (error) {
    console.error("Media proxy error:", error);
    return new NextResponse("Internal Server Error", { status: 500 });
  }
}
