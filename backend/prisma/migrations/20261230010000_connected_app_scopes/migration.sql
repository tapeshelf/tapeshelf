ALTER TABLE "AppToken"
 ADD COLUMN "clientId" TEXT NOT NULL DEFAULT 'extension',
 ADD COLUMN "scopes" TEXT[] NOT NULL DEFAULT ARRAY['profile:read','categories:read','videos:upload']::TEXT[];

