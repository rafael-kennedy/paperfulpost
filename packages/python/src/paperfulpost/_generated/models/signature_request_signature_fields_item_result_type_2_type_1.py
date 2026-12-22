from enum import StrEnum

class SignatureRequestSignatureFieldsItemResultType2Type1(StrEnum):
    ALTERNATIVE_METHOD = "alternative_method"
    BLANK = "blank"
    SIGNED = "signed"
    UNCLEAR = "unclear"

    def __str__(self) -> str:
        return str(self.value)
