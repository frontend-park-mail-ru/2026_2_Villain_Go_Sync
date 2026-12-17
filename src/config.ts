declare const process: {
  env: {
    API_URL: string;
    NODE_ENV: string;
  };
};

export const APP_NAME = 'HireNoon';
export const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Адрес бэкенда подставляется при сборке из переменной окружения API_URL (см. webpack.config.js).
export const API_URL = process.env.API_URL;
