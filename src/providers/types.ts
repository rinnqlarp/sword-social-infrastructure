export type ProviderName="meta"|"tiktok"|"youtube";
export type OAuthTokens={accessToken:string;refreshToken?:string;expiresIn?:number;scopes:string[]};
export type ConnectedIdentity={providerUserId:string;username?:string;displayName?:string};
export interface ProviderAdapter {authorizationUrl(state:string,verifier?:string):string;exchangeCode(code:string,verifier?:string):Promise<OAuthTokens>;fetchIdentity(tokens:OAuthTokens):Promise<ConnectedIdentity>;}