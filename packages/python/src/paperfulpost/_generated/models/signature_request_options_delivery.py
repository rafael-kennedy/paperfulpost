from enum import StrEnum

class SignatureRequestOptionsDelivery(StrEnum):
    EMAIL = "email"
    LINK = "link"
    MAIL = "mail"
    MAIL_WITH_RETURN_ENVELOPE = "mail_with_return_envelope"

    def __str__(self) -> str:
        return str(self.value)
