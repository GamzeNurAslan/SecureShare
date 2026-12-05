import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { authAPI, getApiErrorMessage } from "../services/api";

function ResetPassword() {
    const [searchParams] = useSearchParams();
    const [resetToken] = useState(() => searchParams.get("token") || "");
    const [password, setPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [error, setError] = useState("");
    const [message, setMessage] = useState("");
    const [loading, setLoading] = useState(false);
    const [complete, setComplete] = useState(false);
    const [lightMode, setLightMode] = useState(false);

    useEffect(() => {
        if (resetToken) {
            window.history.replaceState({}, document.title, window.location.pathname);
        }
    }, [resetToken]);

    const handleSubmit = async (event) => {
        event.preventDefault();
        setError("");
        setMessage("");

        if (!resetToken) {
            setError("Sıfırlama bağlantısı geçersiz veya süresi dolmuş. Yeni bir bağlantı isteyin.");
            return;
        }

        if (
            password.length < 12 ||
            !/[a-z]/.test(password) ||
            !/[A-Z]/.test(password) ||
            !/\d/.test(password) ||
            !/[^A-Za-z0-9]/.test(password)
        ) {
            setError("Parola en az 12 karakter olmalı; büyük harf, küçük harf, rakam ve sembol içermeli.");
            return;
        }

        if (password !== confirmPassword) {
            setError("Parolalar eşleşmiyor.");
            return;
        }

        setLoading(true);
        try {
            const response = await authAPI.resetPassword(resetToken, password);
            setMessage(response.data.message);
            setComplete(true);
            setPassword("");
            setConfirmPassword("");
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
                <h1>Yeni parolanızı belirleyin</h1>
                <p className="subtitle">Yeni parolanız en az 12 karakter olmalı; büyük harf, küçük harf, rakam ve sembol içermeli.</p>

                {!complete && (
                    <form onSubmit={handleSubmit}>
                        <label htmlFor="new-password">Yeni parola</label>
                        <input
                            id="new-password"
                            type="password"
                            autoComplete="new-password"
                            placeholder="Yeni parolanızı girin"
                            value={password}
                            onChange={(event) => setPassword(event.target.value)}
                            required
                        />

                        <label htmlFor="confirm-password">Yeni parola tekrar</label>
                        <input
                            id="confirm-password"
                            type="password"
                            autoComplete="new-password"
                            placeholder="Yeni parolanızı tekrar girin"
                            value={confirmPassword}
                            onChange={(event) => setConfirmPassword(event.target.value)}
                            required
                        />

                        {error && <div className="error-message" role="alert">{error}</div>}
                        <button type="submit" disabled={loading || !resetToken}>
                            {loading ? "Parola yenileniyor..." : "Parolayı yenile"}
                        </button>
                    </form>
                )}

                {error && complete && <div className="error-message" role="alert">{error}</div>}
                {message && <div className="auth-notice success" role="status">{message}</div>}

                <p className="auth-footer">
                    <Link className="auth-pill auth-pill-primary" to="/login">Giriş yap</Link>
                    {!resetToken && <Link className="auth-pill auth-pill-secondary" to="/forgot-password">Yeni bağlantı iste</Link>}
                </p>
            </div>
        </div>
    );
}

export default ResetPassword;
