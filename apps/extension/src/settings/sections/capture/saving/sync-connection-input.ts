import {
  parseConnectionAuthentication,
  type S3ConnectionAuthentication,
  type SyncConnectionAuthentication,
} from '../../../../composition/persistence/remote-connection/model';
import {
  S3_ACCOUNT_ID,
  awsS3Endpoint,
  parseS3Location,
  sameS3Location,
  s3Prefix,
  s3RootUrl,
  type S3Location,
} from '../../../../contracts/sync-s3';

/** Only an initial create or discovery supplies an address to the runtime. */
export interface ConnectionInput {
  mode: 'create' | 'join';
  url: string;
  accountId: string;
  authentication: SyncConnectionAuthentication;
  s3?: S3Location;
}

/** Editable address. Prefix text is decoded and never contains authentication. */
export interface S3AddressDraft extends S3Location {
  service: 'amazon' | 'compatible';
  prefix: string;
}

export const emptyS3Address: S3AddressDraft = {
  service: 'amazon',
  endpoint: '',
  bucket: '',
  region: '',
  prefix: '',
  addressing: 'path',
};

/** Keep credentials in the mounted form. The controller publishes only address data. */
export interface S3CredentialDraft {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
}

export const emptyS3Credentials: S3CredentialDraft = {
  accessKeyId: '',
  secretAccessKey: '',
  sessionToken: '',
};

/** Build the same canonical URL for the preview and the permission request. */
export function s3Destination(
  draft: S3AddressDraft,
  mode: 'create' | 'join' | 'locked',
  child = ''
) {
  const { bucket, region, prefix } = draft;
  const amazon = draft.service === 'amazon';
  const endpoint = amazon ? awsS3Endpoint(region) : draft.endpoint.trim().replace(/\/$/u, '');
  const addressing = amazon ? (bucket.includes('.') ? 'path' : 'virtual') : draft.addressing;
  const s3 = parseS3Location({ endpoint, bucket, region, addressing });
  const parentPrefix = prefix && !prefix.endsWith('/') ? `${prefix}/` : prefix;
  const rootUrl = s3 && s3RootUrl(s3, parentPrefix + child);
  if (!s3 || !rootUrl) return null;
  if (mode === 'create') {
    // Reserve room for the generated workspace segment before the host permission prompt.
    if (!s3RootUrl(s3, `${parentPrefix}Sniptale-00000000-0000-4000-8000-000000000000/`))
      return null;
  }
  return { s3, rootUrl };
}

/** An explicit search or selection can change the native identity while keeping the entered keys. */
export type S3DraftScope = { s3: S3Location; rootUrl: string } & (
  | { step: 'create' | 'join' }
  | { step: 'observed'; incarnation: string }
);

/** A different setup in another Settings tab must not inherit the draft, even at the same URL. */
export function keepsS3Draft(
  scope: S3DraftScope | null,
  s3: S3Location,
  rootUrl: string,
  incarnation: string,
  allocation: boolean
): boolean {
  if (!scope || !sameS3Location(scope.s3, s3)) return false;
  if (scope.step === 'create') {
    // Native allocation validates the generated child name and the complete parent URL.
    return allocation && new URL('../', rootUrl).href === scope.rootUrl;
  }
  if (scope.rootUrl !== rootUrl) return false;
  return scope.step === 'observed' ? scope.incarnation === incarnation : !allocation;
}

/** A restored selection is identified by the native address, even after a worker restart. */
export function restoreS3Address(s3: S3Location, rootUrl: string): S3AddressDraft {
  const amazon =
    s3.endpoint === awsS3Endpoint(s3.region) &&
    s3.addressing === (s3.bucket.includes('.') ? 'path' : 'virtual');
  const prefix = s3Prefix(s3, rootUrl);
  if (prefix === null) throw new Error('Invalid S3 workspace address');
  return { ...s3, service: amazon ? 'amazon' : 'compatible', prefix };
}

/** Accept a complete key pair, with a session token only when provided. */
export function s3Credentials(draft: S3CredentialDraft): S3ConnectionAuthentication | null {
  const { accessKeyId, secretAccessKey, sessionToken } = draft;
  return parseConnectionAuthentication(
    { kind: 's3', accessKeyId, secretAccessKey, ...(sessionToken ? { sessionToken } : {}) },
    S3_ACCOUNT_ID,
    's3'
  );
}
