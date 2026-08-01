import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const s3 = new S3Client({ region: process.env.AWS_REGION ?? "us-east-1" });
const bucket = process.env.S3_BUCKET ?? "logistic-pdf-editor-dev";

export async function getUploadUrl(s3Key: string): Promise<string> {
  if (process.env.NODE_ENV === "development" && !process.env.S3_BUCKET) {
    return `http://localhost:3001/api/dev-upload/${encodeURIComponent(s3Key)}`;
  }

  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: s3Key,
    ContentType: "application/pdf",
  });

  return getSignedUrl(s3, command, { expiresIn: 3600 });
}

export async function getDownloadUrl(s3Key: string): Promise<string> {
  if (process.env.NODE_ENV === "development" && !process.env.S3_BUCKET) {
    return `http://localhost:3001/api/dev-download/${encodeURIComponent(s3Key)}`;
  }

  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: s3Key,
  });

  return getSignedUrl(s3, command, { expiresIn: 3600 });
}

export async function uploadDevFile(
  s3Key: string,
  data: Buffer,
): Promise<void> {
  if (process.env.NODE_ENV === "development" && !process.env.S3_BUCKET) {
    devFiles.set(s3Key, data);
    return;
  }

  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: s3Key,
      Body: data,
      ContentType: "application/pdf",
    }),
  );
}

export function getDevFile(s3Key: string): Buffer | undefined {
  return devFiles.get(s3Key);
}

const devFiles = new Map<string, Buffer>();
