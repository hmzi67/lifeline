import { Link } from 'react-router-dom';
import {
  FacebookIcon,
  LinkedinIcon,
  InstagramIcon
} from 'lucide-react';

export default function Footer() {
  const footerLinks = [
    { name: 'About Us', href: '/business' },
    { name: 'Careers', href: '/careers' },
    { name: 'Contact Us', href: '/contact' },
    { name: 'Blogs', href: '/blog' }
  ];

  const socialLinks = [
    { name: 'LinkedIn', icon: LinkedinIcon, href: 'https://www.linkedin.com/company/lifelineappofficial/' },
    { name: 'Facebook', icon: FacebookIcon, href: 'https://web.facebook.com/lifelineappofficial/' },
    { name: 'Instagram', icon: InstagramIcon, href: 'https://www.instagram.com/lifelineappofficial/' }
  ];

  return (
    <footer className="bg-primary text-white">
      {/* Main Footer Content */}
      <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-12 lg:py-16 flex flex-col">
        {/* Below lg everything is centred, with the logo and tagline first */}
        <img
          src="/logo-dark.webp"
          alt="Lifeline"
          width={157}
          height={101}
          loading="lazy"
          className="lg:hidden w-28 h-auto mx-auto mb-4"
        />

        {/* Navigation and Social Links Section */}
        <div className="order-2 lg:order-1 flex flex-col lg:flex-row justify-between items-center gap-8 lg:gap-4 mt-8 lg:mt-0 lg:mb-12">
          {/* Navigation Links */}
          <div>
            <div className="flex flex-wrap justify-center lg:justify-start gap-x-5 sm:gap-x-8 lg:gap-x-16 gap-y-2 sm:gap-y-6">
              {footerLinks.map((link) => (
                <Link
                  key={link.name}
                  to={link.href}
                  className="py-1 text-white text-base sm:text-lg lg:text-xl font-medium hover:text-white/80 transition-colors duration-200"
                >
                  {link.name}
                </Link>
              ))}
            </div>
          </div>

          {/* Social Links */}
          <div>
            <div className="flex space-x-4">
              {socialLinks.map((social) => {
                const Icon = social.icon;
                return (
                  <a
                    key={social.name}
                    href={social.href}
                    className="w-11 h-11 sm:w-12 sm:h-12 bg-white rounded-full flex items-center justify-center text-primary-700 hover:bg-gray-100 transition-colors duration-200 hover:scale-105 transform"
                    aria-label={social.name}
                  >
                    <Icon size={18} className="sm:w-5 sm:h-5" />
                  </a>
                );
              })}
            </div>
          </div>
        </div>

        {/* Company Description Section */}
        <div className="order-1 lg:order-2">
          <div className="max-w-xs sm:max-w-none mx-auto lg:mx-0 lg:max-w-3xl xl:max-w-4xl">
            <p className="text-white text-sm sm:text-base lg:text-lg leading-relaxed text-center lg:text-left">
              Transform your fitness journey with LifeLine. Smart tracking for a healthier you.
            </p>
          </div>
        </div>
      </div>

      {/* Footer Bottom */}
      <div className="border-t border-white/30">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="flex flex-col lg:flex-row justify-between items-center gap-4 lg:gap-6">
            {/* Logo */}
            <div className="hidden lg:flex items-center">
              <div className="relative">
                <img
                  src="/logo-dark.webp"
                  alt="Lifeline"
                  width={157}
                  height={101}
                  loading="lazy"
                  className="w-32 h-32 object-contain"
                />
              </div>
            </div>

            {/* Copyright */}
            <div className="text-center order-2 lg:order-none">
              <p className="text-white text-sm sm:text-base">
                © {new Date().getFullYear()} All rights reserved.
              </p>
            </div>

            {/* Legal Links */}
            <div className="order-1 lg:order-none max-w-64 sm:max-w-none flex flex-wrap justify-center gap-x-5 gap-y-1 sm:gap-x-6 lg:gap-8">
              <Link
                to="/terms"
                className="py-1 text-white hover:text-white/80 transition-colors duration-200 text-sm sm:text-base"
              >
                Terms
              </Link>
              <Link
                to="/privacy"
                className="py-1 text-white hover:text-white/80 transition-colors duration-200 text-sm sm:text-base"
              >
                Privacy
              </Link>
              <Link
                to="/delete-account"
                className="py-1 text-white hover:text-white/80 transition-colors duration-200 text-sm sm:text-base"
              >
                Delete Account
              </Link>
              <Link
                to="/cookies"
                className="py-1 text-white hover:text-white/80 transition-colors duration-200 text-sm sm:text-base"
              >
                Cookies
              </Link>
              <Link
                to="/copyright"
                className="py-1 text-white hover:text-white/80 transition-colors duration-200 text-sm sm:text-base"
              >
                Copyright
              </Link>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}