const backend = process.env.BELSTAT_API_URL || 'http://127.0.0.1:8001';
module.exports = {
  async rewrites() {
    return [{ source: '/api/:path*', destination: backend + '/api/:path*' }];
  },
};
