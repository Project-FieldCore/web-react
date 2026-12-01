/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Esconde o ícone "N" do modo dev, que ficava sobre o rodapé do menu lateral.
  devIndicators: false,
  // Self-contained Node server for EC2/systemd (see docs/DEPLOY_EC2.md).
  output: 'standalone',
};
module.exports = nextConfig;
