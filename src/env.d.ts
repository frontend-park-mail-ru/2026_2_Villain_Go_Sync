declare module '*.hbs' {
  const template: (context?: object) => string;
  export default template;
}

declare module '*.scss';

declare const process: {
  env: {
    API_URL: string;
    NODE_ENV: string;
    RUNTIME_CONFIG_ENABLED: boolean;
  };
};
