from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.signature_request_result_type_0_attestation_type_1 import SignatureRequestResultType0AttestationType1
from ..models.signature_request_result_type_0_attestation_type_2_type_1 import SignatureRequestResultType0AttestationType2Type1
from ..models.signature_request_result_type_0_attestation_type_3_type_1 import SignatureRequestResultType0AttestationType3Type1
from ..models.signature_request_result_type_0_outcome import SignatureRequestResultType0Outcome
from typing import cast

if TYPE_CHECKING:
  from ..models.signature_request_result_type_0_original import SignatureRequestResultType0Original





T = TypeVar("T", bound="SignatureRequestResultType0")



@_attrs_define
class SignatureRequestResultType0:
    """ 
        Attributes:
            outcome (SignatureRequestResultType0Outcome):
            received_at (None | str):
            postmark (None):
            scan (None | str):
            receipt (None | str): Traceability accounts only: the signed custody receipt, a compact JWS (EdDSA) to verify
                against the published key set of the request's mode; null otherwise or until the request is final. Test receipts
                say livemode false and verify only against the test keys.
            original (SignatureRequestResultType0Original):
            attestation (None | SignatureRequestResultType0AttestationType1 |
                SignatureRequestResultType0AttestationType2Type1 | SignatureRequestResultType0AttestationType3Type1): The
                attester's finding on the paper when attestation was ordered and done: no_sign_of_printing, printed (outcome
                rejected) or alternative_method (a stamp, a mark, an assistive device); null otherwise.
     """

    outcome: SignatureRequestResultType0Outcome
    received_at: None | str
    postmark: None
    scan: None | str
    receipt: None | str
    original: SignatureRequestResultType0Original
    attestation: None | SignatureRequestResultType0AttestationType1 | SignatureRequestResultType0AttestationType2Type1 | SignatureRequestResultType0AttestationType3Type1
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        from ..models.signature_request_result_type_0_original import SignatureRequestResultType0Original # noqa: PLC0415
        outcome = self.outcome.value

        received_at: None | str
        received_at = self.received_at

        postmark = self.postmark

        scan: None | str
        scan = self.scan

        receipt: None | str
        receipt = self.receipt

        original = self.original.to_dict()

        attestation: None | str
        if isinstance(self.attestation, SignatureRequestResultType0AttestationType1):
            attestation = self.attestation.value
        elif isinstance(self.attestation, SignatureRequestResultType0AttestationType2Type1):
            attestation = self.attestation.value
        elif isinstance(self.attestation, SignatureRequestResultType0AttestationType3Type1):
            attestation = self.attestation.value
        else:
            attestation = self.attestation


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "outcome": outcome,
            "received_at": received_at,
            "postmark": postmark,
            "scan": scan,
            "receipt": receipt,
            "original": original,
            "attestation": attestation,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.signature_request_result_type_0_original import SignatureRequestResultType0Original # noqa: PLC0415
        d = dict(src_dict)
        outcome = SignatureRequestResultType0Outcome(d.pop("outcome"))




        def _parse_received_at(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        received_at = _parse_received_at(d.pop("received_at"))


        postmark = d.pop("postmark")

        def _parse_scan(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        scan = _parse_scan(d.pop("scan"))


        def _parse_receipt(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        receipt = _parse_receipt(d.pop("receipt"))


        original = SignatureRequestResultType0Original.from_dict(d.pop("original"))




        def _parse_attestation(data: object) -> None | SignatureRequestResultType0AttestationType1 | SignatureRequestResultType0AttestationType2Type1 | SignatureRequestResultType0AttestationType3Type1:
            if data is None:
                return data
            try:
                if not isinstance(data, str):
                    raise TypeError()
                attestation_type_1 = SignatureRequestResultType0AttestationType1(data)



                return attestation_type_1
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            try:
                if not isinstance(data, str):
                    raise TypeError()
                attestation_type_2_type_1 = SignatureRequestResultType0AttestationType2Type1(data)



                return attestation_type_2_type_1
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            try:
                if not isinstance(data, str):
                    raise TypeError()
                attestation_type_3_type_1 = SignatureRequestResultType0AttestationType3Type1(data)



                return attestation_type_3_type_1
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(None | SignatureRequestResultType0AttestationType1 | SignatureRequestResultType0AttestationType2Type1 | SignatureRequestResultType0AttestationType3Type1, data)

        attestation = _parse_attestation(d.pop("attestation"))


        signature_request_result_type_0 = cls(
            outcome=outcome,
            received_at=received_at,
            postmark=postmark,
            scan=scan,
            receipt=receipt,
            original=original,
            attestation=attestation,
        )


        signature_request_result_type_0.additional_properties = d
        return signature_request_result_type_0

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
