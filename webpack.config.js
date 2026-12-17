import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import CopyPlugin from 'copy-webpack-plugin';
import ForkTsCheckerWebpackPlugin from 'fork-ts-checker-webpack-plugin';
import HtmlWebpackPlugin from 'html-webpack-plugin';
import MiniCssExtractPlugin from 'mini-css-extract-plugin';
import MinimizerPlugin from 'minimizer-webpack-plugin';
import webpack from 'webpack';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

// Настройки можно положить в файл .env в корне проекта. Переменные, уже заданные в окружении, он не перекрывает.
try {
  process.loadEnvFile(path.join(rootDir, '.env'));
} catch (error) {
  if (error.code !== 'ENOENT') {
    throw error;
  }
}

const PORT = Number(process.env.PORT) || 8000;
const API_URL = (process.env.API_URL || 'http://localhost:8080/api').replace(/\/+$/, '');
const ONLINECONF_DEV_TARGET = process.env.ONLINECONF_DEV_TARGET || 'http://127.0.0.1:8081';

/**
 * Встраивает в воркер список готовых файлов приложения и хеш их содержимого.
 * @param {import('webpack').Compiler} compiler Компилятор production-сборки.
 */
function offlineAssets(compiler) {
  compiler.hooks.thisCompilation.tap('OfflineAssets', (compilation) => {
    compilation.hooks.processAssets.tap({
      name: 'OfflineAssets',
      stage: webpack.Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE_TRANSFER,
    }, (assets) => {
      const files = Object.keys(assets).filter((name) =>
        name !== 'sw.js' && !name.endsWith('.map') && !/^(admin\/|(?:css|js)\/onlineconf\.)/.test(name),
      ).sort();
      const hash = createHash('sha256');
      for (const file of files) { hash.update(file).update(assets[file].buffer()); }
      const manifest = { version: hash.digest('hex').slice(0, 16), paths: files.map((name) => '/' + name) };
      compilation.updateAsset('sw.js', (source) => new webpack.sources.ConcatSource(
        `const OFFLINE_ASSETS = ${JSON.stringify(manifest)};\n`, source,
      ));
    });
  });
}

export default (env, { mode }) => {
  const isProduction = mode === 'production';
  const hash = isProduction ? '.[contenthash]' : '';

  return {
    entry: {
      main: { import: './src/index.ts', runtime: isProduction ? 'runtime' : undefined },
      onlineconf: './src/admin/index.ts',
      ...(isProduction ? { sw: { import: './src/sw.ts', filename: 'sw.js' } } : {}),
    },
    output: {
      path: path.join(rootDir, 'dist'),
      filename: `js/[name]${hash}.js`,
      publicPath: '/',
      clean: true,
    },
    resolve: {
      extensions: ['.ts', '.js'],
    },
    devtool: isProduction ? 'source-map' : 'eval-cheap-module-source-map',
    optimization: isProduction ? {
      // Общие шаблоны, утилиты и Handlebars выносим отдельно. Воркер должен остаться одним файлом.
      splitChunks: { chunks: (chunk) => chunk.name !== 'sw', minSize: 3 * 1024 },
      minimizer: [
        '...', // Сохраняем встроенную минификацию JavaScript через Terser.
        new MinimizerPlugin({
          test: /\.(css|svg)$/i,
          parallel: false,
          minify: [
            { implementation: MinimizerPlugin.lightningCssMinify },
            { implementation: MinimizerPlugin.svgoMinify, options: { encodeOptions: { multipass: true } } },
          ],
        }),
      ],
    } : undefined,
    module: {
      rules: [
        { test: /\.ts$/, exclude: /node_modules/, loader: 'babel-loader' },
        {
          test: /\.hbs$/,
          loader: 'handlebars-loader',
          // В шаблонах используются только известные при сборке хелперы.
          options: { precompileOptions: { knownHelpersOnly: true } },
        },
        {
          test: /\.scss$/,
          // Абсолютные пути к файлам из public/ сохраняются после оптимизации.
          use: [MiniCssExtractPlugin.loader, { loader: 'css-loader', options: { url: false } }, 'sass-loader'],
        },
      ],
    },
    plugins: [
      new HtmlWebpackPlugin({ template: './src/index.html', chunks: ['main'] }),
      new HtmlWebpackPlugin({
        template: './src/admin/index.html',
        filename: 'admin/onlineconf/index.html',
        chunks: ['onlineconf'],
      }),
      new MiniCssExtractPlugin({ filename: `css/[name]${hash}.css` }),
      new CopyPlugin({ patterns: [{ from: 'public' }] }),
      new webpack.DefinePlugin({
        'process.env.API_URL': JSON.stringify(API_URL),
      }),
      new ForkTsCheckerWebpackPlugin(),
      ...(isProduction ? [offlineAssets] : []),
    ],
    devServer: {
      port: PORT,
      proxy: [{ context: ['/api/onlineconf'], target: ONLINECONF_DEV_TARGET }],
      historyApiFallback: {
        rewrites: [{ from: /^\/admin\/onlineconf\/?$/, to: '/admin/onlineconf/index.html' }],
      },
      static: false,
      ...(isProduction ? {
        hot: false,
        liveReload: false,
        client: false,
        webSocketServer: false,
        devMiddleware: { etag: 'strong' },
      } : {}),
    },
  };
};
