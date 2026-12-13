export type Locale = "en";

const dictionary = {
  en: {
    appName: "MFileManager",
    adminLogin: "Admin login",
    username: "Username",
    password: "Password",
    signIn: "Sign in",
    loading: "Loading...",
    logout: "Logout",
    signedInAs: "Signed in as"
  }
} as const;

export const t = (key: keyof typeof dictionary.en, locale: Locale = "en"): string => {
  return dictionary[locale][key];
};
