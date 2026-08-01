import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";
import { maskPhoneNumber } from "./phone-utils.js";

const sns = new SNSClient({ region: process.env.AWS_REGION ?? "us-east-1" });

export async function sendDriverInviteSms(
  phoneNumber: string,
  message: string,
): Promise<void> {
  if (process.env.NODE_ENV === "development" && !process.env.SNS_TOPIC_ARN) {
    console.info(
      `[DEV SMS to ${maskPhoneNumber(phoneNumber)}]: ${message}`,
    );
    return;
  }

  const topicArn = process.env.SNS_TOPIC_ARN;
  if (topicArn) {
    await sns.send(
      new PublishCommand({
        TopicArn: topicArn,
        Message: message,
        Subject: "Document signing request",
        MessageAttributes: {
          phoneNumber: {
            DataType: "String",
            StringValue: phoneNumber,
          },
        },
      }),
    );
    return;
  }

  await sns.send(
    new PublishCommand({
      PhoneNumber: phoneNumber,
      Message: message,
    }),
  );
}

export async function sendOtpSmsDevOnly(
  phoneNumber: string,
  code: string,
): Promise<void> {
  const message = `Your Logistic PDF Editor login code is ${code}. It expires in 5 minutes.`;
  console.info(`[DEV OTP to ${maskPhoneNumber(phoneNumber)}]: ${code}`);

  if (process.env.SNS_TOPIC_ARN || process.env.NODE_ENV === "production") {
    await sendDriverInviteSms(phoneNumber, message);
  }
}
