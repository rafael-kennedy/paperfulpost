from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.signature_request_result_type_0_original_disposition import SignatureRequestResultType0OriginalDisposition
from ..models.signature_request_result_type_0_original_state import SignatureRequestResultType0OriginalState
from typing import cast

if TYPE_CHECKING:
  from ..models.signature_request_result_type_0_original_release_type_0 import SignatureRequestResultType0OriginalReleaseType0





T = TypeVar("T", bound="SignatureRequestResultType0Original")



@_attrs_define
class SignatureRequestResultType0Original:
    """ 
        Attributes:
            disposition (SignatureRequestResultType0OriginalDisposition):
            state (SignatureRequestResultType0OriginalState): pending until the paper is filed or shredded; held in a
                numbered sleeve; destroyed (cross-cut shredded before a witness); released by tracked mail. original.disposed
                fires when it is filed for a hold, destroyed or released.
            held_until (None | str): For a hold, the end of the hold; extend it before then with extend_original.
            release (None | SignatureRequestResultType0OriginalReleaseType0): The release asked for with release_original,
                if any.
     """

    disposition: SignatureRequestResultType0OriginalDisposition
    state: SignatureRequestResultType0OriginalState
    held_until: None | str
    release: None | SignatureRequestResultType0OriginalReleaseType0
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        from ..models.signature_request_result_type_0_original_release_type_0 import SignatureRequestResultType0OriginalReleaseType0 # noqa: PLC0415
        disposition = self.disposition.value

        state = self.state.value

        held_until: None | str
        held_until = self.held_until

        release: dict[str, Any] | None
        if isinstance(self.release, SignatureRequestResultType0OriginalReleaseType0):
            release = self.release.to_dict()
        else:
            release = self.release


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "disposition": disposition,
            "state": state,
            "held_until": held_until,
            "release": release,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.signature_request_result_type_0_original_release_type_0 import SignatureRequestResultType0OriginalReleaseType0 # noqa: PLC0415
        d = dict(src_dict)
        disposition = SignatureRequestResultType0OriginalDisposition(d.pop("disposition"))




        state = SignatureRequestResultType0OriginalState(d.pop("state"))




        def _parse_held_until(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        held_until = _parse_held_until(d.pop("held_until"))


        def _parse_release(data: object) -> None | SignatureRequestResultType0OriginalReleaseType0:
            if data is None:
                return data
            try:
                if not isinstance(data, dict):
                    raise TypeError()
                release_type_0 = SignatureRequestResultType0OriginalReleaseType0.from_dict(data)



                return release_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(None | SignatureRequestResultType0OriginalReleaseType0, data)

        release = _parse_release(d.pop("release"))


        signature_request_result_type_0_original = cls(
            disposition=disposition,
            state=state,
            held_until=held_until,
            release=release,
        )


        signature_request_result_type_0_original.additional_properties = d
        return signature_request_result_type_0_original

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
