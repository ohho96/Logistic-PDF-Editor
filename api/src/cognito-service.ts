import { randomUUID } from "node:crypto";
import {
  AdminCreateUserCommand,
  AdminGetUserCommand,
  CognitoIdentityProviderClient,
  InitiateAuthCommand,
  ListUsersCommand,
  RespondToAuthChallengeCommand,
  type AuthenticationResultType,
} from "@aws-sdk/client-cognito-identity-provider";
import type { UserRole } from "@logistic-pdf/shared-types";
import { generateOtpCode, normalizePhoneNumber } from "./phone-utils.js";
import { sendOtpSmsDevOnly } from "./sns-service.js";

const client = new CognitoIdentityProviderClient({
  region: process.env.AWS_REGION ?? "us-east-1",
});

interface OtpSession {
  phoneNumber: string;
  code: string;
  expiresAt: number;
  cognitoSession?: string;
}

const devOtpSessions = new Map<string, OtpSession>();

function getUserPoolId(): string | undefined {
  return process.env.COGNITO_USER_POOL_ID;
}

function getClientId(): string | undefined {
  return process.env.COGNITO_CLIENT_ID;
}

function isCognitoConfigured(): boolean {
  return Boolean(getUserPoolId() && getClientId());
}

export async function ensureDriverCognitoUser(
  phoneInput: string,
  name: string,
): Promise<string> {
  const phoneNumber = normalizePhoneNumber(phoneInput);
  const userPoolId = getUserPoolId();

  if (!userPoolId || !isCognitoConfigured()) {
    return `dev-driver-${phoneNumber.replace(/\D/g, "")}`;
  }

  const existing = await findCognitoUserByPhone(userPoolId, phoneNumber);
  if (existing) {
    return existing;
  }

  const result = await client.send(
    new AdminCreateUserCommand({
      UserPoolId: userPoolId,
      Username: phoneNumber,
      MessageAction: "SUPPRESS",
      UserAttributes: [
        { Name: "phone_number", Value: phoneNumber },
        { Name: "phone_number_verified", Value: "true" },
        { Name: "name", Value: name },
        { Name: "custom:role", Value: "terminal" },
      ],
    }),
  );

  const userId = result.User?.Username;
  if (!userId) {
    throw new Error("Failed to create Cognito user for driver");
  }

  return userId;
}

async function findCognitoUserByPhone(
  userPoolId: string,
  phoneNumber: string,
): Promise<string | null> {
  try {
    const result = await client.send(
      new AdminGetUserCommand({
        UserPoolId: userPoolId,
        Username: phoneNumber,
      }),
    );
    return result.Username ?? null;
  } catch {
    const list = await client.send(
      new ListUsersCommand({
        UserPoolId: userPoolId,
        Filter: `phone_number = "${phoneNumber}"`,
        Limit: 1,
      }),
    );

    return list.Users?.[0]?.Username ?? null;
  }
}

export async function startPhoneAuth(phoneInput: string): Promise<{
  session: string;
  phoneNumber: string;
}> {
  const phoneNumber = normalizePhoneNumber(phoneInput);
  const userPoolId = getUserPoolId();
  const clientId = getClientId();

  if (userPoolId && clientId && isCognitoConfigured()) {
    try {
      const result = await client.send(
        new InitiateAuthCommand({
          ClientId: clientId,
          AuthFlow: "USER_AUTH",
          AuthParameters: {
            USERNAME: phoneNumber,
            PREFERRED_CHALLENGE: "SMS_OTP",
          },
        }),
      );

      if (result.ChallengeName === "SMS_OTP" && result.Session) {
        return {
          session: result.Session,
          phoneNumber,
        };
      }
    } catch (err) {
      console.warn("Cognito SMS_OTP failed, falling back to dev OTP:", err);
    }
  }

  const code = generateOtpCode();
  const session = `dev-${randomUUID()}`;
  const expiresAt = Date.now() + 5 * 60 * 1000;

  devOtpSessions.set(session, { phoneNumber, code, expiresAt });
  await sendOtpSmsDevOnly(phoneNumber, code);

  return { session, phoneNumber };
}

export async function verifyPhoneAuth(
  phoneInput: string,
  code: string,
  session: string,
): Promise<{
  token: string;
  refreshToken?: string;
  expiresIn: number;
  userId: string;
  role: UserRole;
}> {
  const phoneNumber = normalizePhoneNumber(phoneInput);
  const userPoolId = getUserPoolId();
  const clientId = getClientId();

  if (
    userPoolId &&
    clientId &&
    isCognitoConfigured() &&
    !session.startsWith("dev-")
  ) {
    const result = await client.send(
      new RespondToAuthChallengeCommand({
        ClientId: clientId,
        ChallengeName: "SMS_OTP",
        Session: session,
        ChallengeResponses: {
          USERNAME: phoneNumber,
          SMS_OTP_CODE: code,
        },
      }),
    );

    const auth = result.AuthenticationResult;
    if (!auth?.AccessToken) {
      throw new Error("Invalid verification code");
    }

    return mapAuthResult(auth, phoneNumber);
  }

  const devSession = devOtpSessions.get(session);
  if (!devSession) {
    throw new Error("Session expired. Request a new code.");
  }

  if (Date.now() > devSession.expiresAt) {
    devOtpSessions.delete(session);
    throw new Error("Verification code expired");
  }

  if (devSession.phoneNumber !== phoneNumber || devSession.code !== code) {
    throw new Error("Invalid verification code");
  }

  devOtpSessions.delete(session);

  const { createDevToken } = await import("./auth.js");
  const userId = `dev-driver-${phoneNumber.replace(/\D/g, "")}`;
  const token = createDevToken(userId, "", "terminal");

  return {
    token,
    expiresIn: 3600,
    userId,
    role: "terminal",
  };
}

function mapAuthResult(
  auth: AuthenticationResultType,
  phoneNumber: string,
): {
  token: string;
  refreshToken?: string;
  expiresIn: number;
  userId: string;
  role: UserRole;
} {
  if (!auth.AccessToken) {
    throw new Error("Authentication failed");
  }

  return {
    token: auth.AccessToken,
    refreshToken: auth.RefreshToken,
    expiresIn: auth.ExpiresIn ?? 3600,
    userId: phoneNumber,
    role: "terminal",
  };
}
