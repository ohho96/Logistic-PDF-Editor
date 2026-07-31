import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

const s3 = new S3Client({ region: process.env.AWS_REGION ?? "us-east-1" });
const bucket = process.env.S3_BUCKET ?? "logistic-pdf-editor-dev";

export async function restoreSnapshot(
  documentId: string,
  snapshotKey: string,
): Promise<void> {
  const result = await s3.send(
    new GetObjectCommand({
      Bucket: bucket,
      Key: snapshotKey,
    }),
  );

  const body = result.Body;
  if (!body) {
    throw new Error("Snapshot not found");
  }

  const bytes = await body.transformToByteArray();
  const timestamp = new Date().toISOString();
  const key = `snapshots/${documentId}/${timestamp}.bin`;

  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: Buffer.from(bytes),
      ContentType: "application/octet-stream",
      Metadata: {
        documentId,
        createdAt: timestamp,
        restoredFrom: snapshotKey,
      },
    }),
  );
}
