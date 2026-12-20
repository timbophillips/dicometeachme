import PropTypes from 'prop-types';
import WailukuMark from '../../assets/brand/wailuku-mark.svg';

const LoginPage = ({ hasTopBanner }) => {
    const handleLogin = () => {
        window.location.href = '/api/auth/login';
    };

    return (
        <div className={`flex min-h-screen bg-white dark:bg-slate-900 ${hasTopBanner ? 'pt-12' : ''}`}>
            {/* Left Side - Hero Image */}
            <div className="hidden lg:flex lg:w-1/2 items-center justify-center bg-gradient-to-br from-teal-900 via-teal-800 to-slate-900">
                <img src={WailukuMark} alt="" className="w-48 h-48 drop-shadow-2xl" />
            </div>

            {/* Right Side - Login Form */}
            <div className="flex w-full lg:w-1/2 items-center justify-center p-8 lg:p-16">
                <div className="w-full max-w-md space-y-8">
                    <div className="text-center lg:text-left">
                        <h1 className="text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-5xl mb-4">
                            wailuku
                        </h1>
                        <p className="text-lg text-slate-600 dark:text-slate-300">
                            Turn PACS studies into teaching cases. Sign in with your Radiopaedia account to
                            upload cases to Radiopaedia and export them for teaching.
                        </p>
                    </div>

                    <div className="mt-8">
                        <button
                            onClick={handleLogin}
                            className="w-full flex justify-center py-3 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 transition-colors duration-200"
                        >
                            Sign in with Radiopaedia
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

LoginPage.propTypes = {
    hasTopBanner: PropTypes.bool,
};

export default LoginPage;