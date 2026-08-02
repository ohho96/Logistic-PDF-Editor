package cognito

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider"
	"github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider/types"
	"github.com/google/uuid"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/auth"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/config"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/domain"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/phone"
	snsclient "github.com/ohho96/logistic-pdf-editor/backend/internal/sns"
)

type Service struct {
	cfg  *config.Config
	cip  *cognitoidentityprovider.Client
	sns  *snsclient.Client
	mu   sync.Mutex
	devOtp map[string]otpSession
}

type otpSession struct {
	phoneNumber string
	code        string
	expiresAt   time.Time
}

type PhoneAuthStart struct {
	Session     string
	PhoneNumber string
}

type PhoneAuthResult struct {
	Token        string
	RefreshToken string
	ExpiresIn    int
	UserID       string
	Role         domain.UserRole
}

func NewService(cfg *config.Config, sns *snsclient.Client) (*Service, error) {
	s := &Service{
		cfg:    cfg,
		sns:    sns,
		devOtp: make(map[string]otpSession),
	}
	if isCognitoConfigured(cfg) {
		awsCfg, err := awsconfig.LoadDefaultConfig(context.Background(), awsconfig.WithRegion(cfg.AWSRegion))
		if err != nil {
			return nil, fmt.Errorf("load aws config: %w", err)
		}
		s.cip = cognitoidentityprovider.NewFromConfig(awsCfg)
	}
	return s, nil
}

func isCognitoConfigured(cfg *config.Config) bool {
	return cfg.CognitoUserPoolID != "" && cfg.CognitoClientID != ""
}

func (s *Service) EnsureDriverCognitoUser(ctx context.Context, phoneInput, name string) (string, error) {
	phoneNumber, err := phone.NormalizePhoneNumber(phoneInput)
	if err != nil {
		return "", err
	}

	if !isCognitoConfigured(s.cfg) {
		return devDriverUserID(phoneNumber), nil
	}

	existing, err := s.findCognitoUserByPhone(ctx, phoneNumber)
	if err != nil {
		return "", err
	}
	if existing != "" {
		return existing, nil
	}

	out, err := s.cip.AdminCreateUser(ctx, &cognitoidentityprovider.AdminCreateUserInput{
		UserPoolId:    aws.String(s.cfg.CognitoUserPoolID),
		Username:      aws.String(phoneNumber),
		MessageAction: types.MessageActionTypeSuppress,
		UserAttributes: []types.AttributeType{
			{Name: aws.String("phone_number"), Value: aws.String(phoneNumber)},
			{Name: aws.String("phone_number_verified"), Value: aws.String("true")},
			{Name: aws.String("name"), Value: aws.String(name)},
			{Name: aws.String("custom:role"), Value: aws.String(string(domain.RoleTerminal))},
		},
	})
	if err != nil {
		return "", fmt.Errorf("create cognito driver user: %w", err)
	}
	if out.User == nil || out.User.Username == nil || *out.User.Username == "" {
		return "", errors.New("failed to create Cognito user for driver")
	}

	return *out.User.Username, nil
}

func (s *Service) StartPhoneAuth(ctx context.Context, phoneInput string) (PhoneAuthStart, error) {
	phoneNumber, err := phone.NormalizePhoneNumber(phoneInput)
	if err != nil {
		return PhoneAuthStart{}, err
	}

	if isCognitoConfigured(s.cfg) {
		out, err := s.cip.InitiateAuth(ctx, &cognitoidentityprovider.InitiateAuthInput{
			ClientId: aws.String(s.cfg.CognitoClientID),
			AuthFlow: types.AuthFlowTypeUserAuth,
			AuthParameters: map[string]string{
				"USERNAME":            phoneNumber,
				"PREFERRED_CHALLENGE": "SMS_OTP",
			},
		})
		if err == nil &&
			out.ChallengeName == types.ChallengeNameTypeSmsOtp &&
			out.Session != nil &&
			*out.Session != "" {
			return PhoneAuthStart{
				Session:     *out.Session,
				PhoneNumber: phoneNumber,
			}, nil
		}
		if err != nil {
			log.Printf("Cognito SMS_OTP failed, falling back to dev OTP: %v", err)
		}
	}

	code := phone.GenerateOTPCode()
	session := "dev-" + uuid.NewString()
	expiresAt := time.Now().Add(5 * time.Minute)

	s.mu.Lock()
	s.devOtp[session] = otpSession{
		phoneNumber: phoneNumber,
		code:        code,
		expiresAt:   expiresAt,
	}
	s.mu.Unlock()

	if err := s.sns.SendOTPSMSDevOnly(ctx, phoneNumber, code); err != nil {
		return PhoneAuthStart{}, err
	}

	return PhoneAuthStart{
		Session:     session,
		PhoneNumber: phoneNumber,
	}, nil
}

func (s *Service) VerifyPhoneAuth(ctx context.Context, phoneInput, code, session string) (PhoneAuthResult, error) {
	phoneNumber, err := phone.NormalizePhoneNumber(phoneInput)
	if err != nil {
		return PhoneAuthResult{}, err
	}

	if isCognitoConfigured(s.cfg) && !strings.HasPrefix(session, "dev-") {
		out, err := s.cip.RespondToAuthChallenge(ctx, &cognitoidentityprovider.RespondToAuthChallengeInput{
			ClientId:      aws.String(s.cfg.CognitoClientID),
			ChallengeName: types.ChallengeNameTypeSmsOtp,
			Session:       aws.String(session),
			ChallengeResponses: map[string]string{
				"USERNAME":     phoneNumber,
				"SMS_OTP_CODE": code,
			},
		})
		if err != nil {
			return PhoneAuthResult{}, fmt.Errorf("invalid verification code: %w", err)
		}
		if out.AuthenticationResult == nil || out.AuthenticationResult.AccessToken == nil {
			return PhoneAuthResult{}, errors.New("invalid verification code")
		}

		return mapAuthResult(out.AuthenticationResult, phoneNumber), nil
	}

	s.mu.Lock()
	devSession, ok := s.devOtp[session]
	if ok {
		delete(s.devOtp, session)
	}
	s.mu.Unlock()

	if !ok {
		return PhoneAuthResult{}, errors.New("session expired. Request a new code.")
	}
	if time.Now().After(devSession.expiresAt) {
		return PhoneAuthResult{}, errors.New("verification code expired")
	}
	if devSession.phoneNumber != phoneNumber || devSession.code != code {
		return PhoneAuthResult{}, errors.New("invalid verification code")
	}

	userID := devDriverUserID(phoneNumber)
	token, err := auth.CreateDevToken(s.cfg, userID, "", domain.RoleTerminal)
	if err != nil {
		return PhoneAuthResult{}, err
	}

	return PhoneAuthResult{
		Token:     token,
		ExpiresIn: 3600,
		UserID:    userID,
		Role:      domain.RoleTerminal,
	}, nil
}

func (s *Service) findCognitoUserByPhone(ctx context.Context, phoneNumber string) (string, error) {
	out, err := s.cip.AdminGetUser(ctx, &cognitoidentityprovider.AdminGetUserInput{
		UserPoolId: aws.String(s.cfg.CognitoUserPoolID),
		Username:   aws.String(phoneNumber),
	})
	if err == nil {
		if out.Username != nil {
			return *out.Username, nil
		}
		return "", nil
	}

	list, listErr := s.cip.ListUsers(ctx, &cognitoidentityprovider.ListUsersInput{
		UserPoolId: aws.String(s.cfg.CognitoUserPoolID),
		Filter:     aws.String(fmt.Sprintf(`phone_number = "%s"`, phoneNumber)),
		Limit:      aws.Int32(1),
	})
	if listErr != nil {
		return "", fmt.Errorf("list cognito users by phone: %w", listErr)
	}
	if len(list.Users) == 0 || list.Users[0].Username == nil {
		return "", nil
	}
	return *list.Users[0].Username, nil
}

func mapAuthResult(auth *types.AuthenticationResultType, phoneNumber string) PhoneAuthResult {
	expiresIn := 3600
	if auth.ExpiresIn > 0 {
		expiresIn = int(auth.ExpiresIn)
	}

	result := PhoneAuthResult{
		Token:     aws.ToString(auth.AccessToken),
		ExpiresIn: expiresIn,
		UserID:    phoneNumber,
		Role:      domain.RoleTerminal,
	}
	if auth.RefreshToken != nil {
		result.RefreshToken = *auth.RefreshToken
	}
	return result
}

func devDriverUserID(phoneNumber string) string {
	digits := strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' {
			return r
		}
		return -1
	}, phoneNumber)
	return "dev-driver-" + digits
}
