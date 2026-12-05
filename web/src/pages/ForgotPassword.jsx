import { useState } from "react";
import { Link } from "react-router-dom";
import { authAPI, getApiErrorMessage } from "../services/api";

function ForgotPassword() {
    const [email, setEmail] = useState("");
    const [error, setError] = useState("");
    const [message, setMessage] = useState("");
    const [loading, setLoading] = useState(false);
    const [lightMode, setLightMode] = useState(false);

    const handleSubmit = async (event) => {
        event.preventDefault();
        setError("");
        setMessage("");

        const normalizedEmail = email.trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
            setError("Geçerli bir e-posta adresi girin.");
            return;
        }

        setLoading(true);
        try {
            const response = await authAPI.requestPasswordReset(normalizedEmail);
            setMessage(response.data.message);
        } catch (requestError) {
            setError(getApiErrorMessage(requestError));
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className={`auth-container ${lightMode ? "light-mode" : ""}`}>
            <div className="auth-card">
                <div className="auth-header-row">
                    <div className="logo" aria-label="SecureShare">
                        <img className="brand-icon" src="/secureshare-icon.png" alt="" />
                        <span>SecureShare</span>
                    </div>
                    <button type="button" className="theme-toggle" onClick={() => setLightMode((value) => !value)}>
                        <span aria-hidden="true">{lightMode ? "🌙" : "☀️"}</span>
                        {lightMode ? "Koyu mod" : "Açık mod"}
                    </button>
                </div>

                <div className="auth-eyebrow">HESAP GÜVENLİĞİ</div>
                <h1>Parolanızı yenileyin</h1>
                <p className="subtitle">Hesabınıza bağlı e-posta adresini yazın. Size güvenli bir sıfırlama bağlantısı gönderelim.</p>

                <form onSubmit={handleSubmit}>
                    <label htmlFor="reset-email">E-posta</label>
                    <input
                        id="reset-email"
                        type="email"
                        autoComplete="email"
                        placeholder="ornek@mail.com"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        required
                    />

                    {error && <div className="error-message" role="alert">{error}</div>}
                    {message && <div className="auth-notice success" role="status">{message}</div>}

                    <button type="submit" disabled={loading}>
                        {loading ? "Bağlantı gönderiliyor..." : "Sıfırlama bağlantısı iste"}
                    </button>
                </form>

                <p className="auth-footer">
                    <Link className="auth-pill auth-pill-primary" to="/login">Giriş yap</Link>
                </p>
            </div>
        </div>
    );
}

export default ForgotPassword;
